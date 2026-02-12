import {
    McpServer,
    ResourceTemplate
} from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import https from 'node:https'
import http from 'node:http'
import os from 'node:os'
import { InferenceClient } from '@huggingface/inference'
import { z } from 'zod'

// stdio 환경에서 안정적으로 동작하는 HTTP GET 헬퍼 (IPv4 강제)
function httpGet(
    url: string,
    headers?: Record<string, string>
): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
        const mod = url.startsWith('https') ? https : http
        const req = mod.get(url, { headers, family: 4 }, res => {
            let body = ''
            res.on('data', (chunk: Buffer) => (body += chunk.toString()))
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
        })
        req.on('error', reject)
        req.end()
    })
}

// Create server instance
const SERVER_NAME = 'my-mcp-server'
const SERVER_VERSION = '1.0.0'
const SERVER_START_TIME = new Date().toISOString()

const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION
})

// ─── Resources ────────────────────────────────────────────

// 정적 리소스: 서버 기본 정보
server.registerResource(
    'server-info',
    'server://info',
    {
        title: '서버 정보',
        description: 'MCP 서버의 기본 정보 (이름, 버전, 런타임, OS 등)',
        mimeType: 'application/json'
    },
    async uri => {
        const info = {
            server: {
                name: SERVER_NAME,
                version: SERVER_VERSION,
                startedAt: SERVER_START_TIME
            },
            runtime: {
                nodeVersion: process.version,
                platform: process.platform,
                arch: process.arch,
                pid: process.pid,
                uptime: `${Math.floor(process.uptime())}s`
            },
            system: {
                hostname: os.hostname(),
                osType: os.type(),
                osRelease: os.release(),
                cpus: os.cpus().length,
                totalMemory: `${(os.totalmem() / 1024 / 1024 / 1024).toFixed(1)} GB`,
                freeMemory: `${(os.freemem() / 1024 / 1024 / 1024).toFixed(1)} GB`
            },
            tools: ['greet', 'calc', 'current-time', 'geocode', 'get-weather', 'generate-image']
        }

        return {
            contents: [
                {
                    uri: uri.href,
                    mimeType: 'application/json',
                    text: JSON.stringify(info, null, 2)
                }
            ]
        }
    }
)

// ─── Prompts ──────────────────────────────────────────────

server.registerPrompt(
    'code-review',
    {
        title: '코드 리뷰',
        description:
            '코드를 입력하면 우리 팀 코드리뷰 기준에 맞는 리뷰 프롬프트를 반환합니다.',
        argsSchema: {
            code: z.string().describe('리뷰할 코드')
        }
    },
    ({ code }) => ({
        messages: [
            {
                role: 'user' as const,
                content: {
                    type: 'text' as const,
                    text: `당신은 시니어 소프트웨어 엔지니어이자 코드 리뷰어입니다.
아래 코드를 다음 기준에 따라 체계적으로 리뷰해주세요.

## 코드 리뷰 기준

### 1. 정확성 (Correctness)
- 로직 오류나 버그가 있는가?
- 엣지 케이스가 적절히 처리되고 있는가?
- 에러 핸들링이 충분한가?

### 2. 가독성 (Readability)
- 변수/함수 네이밍이 명확하고 일관적인가?
- 불필요하게 복잡한 로직이 있는가?
- 주석이 필요한 곳에 적절히 작성되어 있는가?

### 3. 유지보수성 (Maintainability)
- 코드 중복(DRY 원칙 위반)이 있는가?
- 단일 책임 원칙(SRP)을 준수하고 있는가?
- 하드코딩된 값이 상수로 분리되어 있는가?

### 4. 성능 (Performance)
- 불필요한 연산이나 메모리 사용이 있는가?
- N+1 쿼리 등 비효율적인 패턴이 있는가?
- 적절한 자료구조를 사용하고 있는가?

### 5. 보안 (Security)
- 입력값 검증이 적절한가?
- SQL 인젝션, XSS 등 취약점이 있는가?
- 민감한 정보가 노출되고 있지 않은가?

### 6. 테스트 가능성 (Testability)
- 단위 테스트 작성이 용이한 구조인가?
- 외부 의존성이 적절히 추상화되어 있는가?

## 출력 형식

각 기준별로 아래 형식으로 리뷰 결과를 작성해주세요:
- ✅ 잘한 점
- ⚠️ 개선 제안 (구체적인 수정 코드 포함)
- 🚨 반드시 수정 필요 (이유와 수정 코드 포함)

마지막에 전체 요약과 총점(10점 만점)을 매겨주세요.

---

\`\`\`
${code}
\`\`\``
                }
            }
        ]
    })
)

// ─── Tools ────────────────────────────────────────────────

server.registerTool(
    'greet',
    {
        description: '이름과 언어를 입력하면 인사말을 반환합니다.',
        inputSchema: z.object({
            name: z.string().describe('인사할 사람의 이름'),
            language: z
                .enum(['ko', 'en', 'ja', 'zh', 'es', 'fr', 'de'])
                .optional()
                .default('en')
                .describe(
                    '인사 언어 (ko=한국어, en=영어, ja=일본어, zh=중국어, es=스페인어, fr=프랑스어, de=독일어)'
                )
        }),
        outputSchema: z.object({
            content: z
                .array(
                    z.object({
                        type: z.literal('text'),
                        text: z.string().describe('인사말')
                    })
                )
                .describe('인사말')
        })
    },
    async ({ name, language }) => {
        const greetings: Record<string, string> = {
            ko: `안녕하세요, ${name}님!`,
            en: `Hey there, ${name}! 👋 Nice to meet you!`,
            ja: `こんにちは、${name}さん！`,
            zh: `你好，${name}！`,
            es: `¡Hola, ${name}! 🙌 ¡Encantado de conocerte!`,
            fr: `Bonjour, ${name} ! 👋 Ravi de vous rencontrer !`,
            de: `Hallo, ${name}! 👋 Freut mich, dich kennenzulernen!`
        }
        const greeting = greetings[language] ?? greetings.en

        return {
            content: [
                {
                    type: 'text' as const,
                    text: greeting
                }
            ],
            structuredContent: {
                content: [
                    {
                        type: 'text' as const,
                        text: greeting
                    }
                ]
            }
        }
    }
)

server.registerTool(
    'calc',
    {
        description: '두 숫자와 연산자를 입력하면 사칙연산 결과를 반환합니다.',
        inputSchema: z.object({
            a: z.number().describe('첫 번째 숫자'),
            b: z.number().describe('두 번째 숫자'),
            operator: z
                .enum(['+', '-', '*', '/'])
                .describe('연산자 (+, -, *, /)')
        }),
        outputSchema: z.object({
            content: z.array(
                z.object({
                    type: z.literal('text'),
                    text: z.string().describe('연산 결과')
                })
            )
        })
    },
    async ({ a, b, operator }) => {
        let result: number

        switch (operator) {
            case '+':
                result = a + b
                break
            case '-':
                result = a - b
                break
            case '*':
                result = a * b
                break
            case '/':
                if (b === 0) {
                    return {
                        content: [
                            {
                                type: 'text' as const,
                                text: '오류: 0으로 나눌 수 없습니다.'
                            }
                        ],
                        structuredContent: {
                            content: [
                                {
                                    type: 'text' as const,
                                    text: '오류: 0으로 나눌 수 없습니다.'
                                }
                            ]
                        }
                    }
                }
                result = a / b
                break
        }

        const text = `${a} ${operator} ${b} = ${result}`

        return {
            content: [{ type: 'text' as const, text }],
            structuredContent: {
                content: [{ type: 'text' as const, text }]
            }
        }
    }
)

server.registerTool(
    'current-time',
    {
        description: '타임존을 입력하면 해당 지역의 현재 시간을 반환합니다.',
        inputSchema: z.object({
            timezone: z
                .string()
                .describe(
                    'IANA 타임존 (예: Asia/Seoul, America/New_York, Europe/London)'
                )
        }),
        outputSchema: z.object({
            content: z.array(
                z.object({
                    type: z.literal('text'),
                    text: z.string().describe('현재 시간 정보')
                })
            )
        })
    },
    async ({ timezone }) => {
        try {
            const now = new Date()
            const formatted = now.toLocaleString('ko-KR', {
                timeZone: timezone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
                weekday: 'long'
            })

            const text = `🕐 [${timezone}] ${formatted}`

            return {
                content: [{ type: 'text' as const, text }],
                structuredContent: {
                    content: [{ type: 'text' as const, text }]
                }
            }
        } catch {
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `오류: '${timezone}'은(는) 유효하지 않은 타임존입니다. IANA 타임존 형식을 사용해주세요. (예: Asia/Seoul)`
                    }
                ],
                structuredContent: {
                    content: [
                        {
                            type: 'text' as const,
                            text: `오류: '${timezone}'은(는) 유효하지 않은 타임존입니다. IANA 타임존 형식을 사용해주세요. (예: Asia/Seoul)`
                        }
                    ]
                }
            }
        }
    }
)

server.registerTool(
    'geocode',
    {
        description:
            '도시 이름이나 주소를 입력하면 Nominatim OpenStreetMap API를 사용하여 위도와 경도 좌표를 반환합니다.',
        inputSchema: z.object({
            query: z
                .string()
                .describe(
                    '검색할 도시 이름 또는 주소 (예: Seoul, 서울특별시, 1600 Amphitheatre Parkway)'
                )
        }),
        outputSchema: z.object({
            content: z.array(
                z.object({
                    type: z.literal('text'),
                    text: z.string().describe('지오코딩 결과')
                })
            )
        })
    },
    async ({ query }) => {
        try {
            const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1&accept-language=ko`
            const response = await httpGet(url, {
                'User-Agent': 'MCP-Geocode-Tool/1.0'
            })

            if (response.status !== 200) {
                throw new Error(`HTTP ${response.status}`)
            }

            const data = JSON.parse(response.body) as Array<{
                display_name: string
                lat: string
                lon: string
            }>

            if (!data.length) {
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `'${query}'에 대한 검색 결과가 없습니다.`
                        }
                    ],
                    structuredContent: {
                        content: [
                            {
                                type: 'text' as const,
                                text: `'${query}'에 대한 검색 결과가 없습니다.`
                            }
                        ]
                    }
                }
            }

            const { display_name, lat, lon } = data[0]
            const text = `📍 ${display_name}\n위도: ${lat}\n경도: ${lon}`

            return {
                content: [{ type: 'text' as const, text }],
                structuredContent: {
                    content: [{ type: 'text' as const, text }]
                }
            }
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error)
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `오류: 지오코딩 요청 실패 - ${msg}`
                    }
                ],
                structuredContent: {
                    content: [
                        {
                            type: 'text' as const,
                            text: `오류: 지오코딩 요청 실패 - ${msg}`
                        }
                    ]
                }
            }
        }
    }
)

server.registerTool(
    'get-weather',
    {
        description:
            '위도와 경도 좌표, 예보 기간을 입력하면 Open-Meteo API를 사용하여 현재 날씨와 일별 예보 정보를 반환합니다.',
        inputSchema: z.object({
            latitude: z.number().describe('위도 (예: 37.5665)'),
            longitude: z.number().describe('경도 (예: 126.978)'),
            forecastDays: z
                .number()
                .int()
                .min(1)
                .max(16)
                .optional()
                .default(3)
                .describe('예보 기간 일수 (1~16, 기본값: 3)')
        }),
        outputSchema: z.object({
            content: z.array(
                z.object({
                    type: z.literal('text'),
                    text: z.string().describe('날씨 정보')
                })
            )
        })
    },
    async ({ latitude, longitude, forecastDays }) => {
        try {
            const currentParams =
                'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,precipitation'
            const dailyParams =
                'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max'
            const url =
                `https://api.open-meteo.com/v1/forecast` +
                `?latitude=${latitude}&longitude=${longitude}` +
                `&current=${currentParams}` +
                `&daily=${dailyParams}` +
                `&forecast_days=${forecastDays}` +
                `&timezone=auto`

            const response = await httpGet(url)

            if (response.status !== 200) {
                throw new Error(`HTTP ${response.status}`)
            }

            const data = JSON.parse(response.body) as {
                latitude: number
                longitude: number
                timezone: string
                current: {
                    time: string
                    temperature_2m: number
                    relative_humidity_2m: number
                    weather_code: number
                    wind_speed_10m: number
                    wind_direction_10m: number
                    precipitation: number
                }
                current_units: Record<string, string>
                daily: {
                    time: string[]
                    weather_code: number[]
                    temperature_2m_max: number[]
                    temperature_2m_min: number[]
                    precipitation_sum: number[]
                    wind_speed_10m_max: number[]
                }
                daily_units: Record<string, string>
            }

            const weatherDescription: Record<number, string> = {
                0: '맑음 ☀️',
                1: '대체로 맑음 🌤️',
                2: '약간 흐림 ⛅',
                3: '흐림 ☁️',
                45: '안개 🌫️',
                48: '안개(서리) 🌫️',
                51: '이슬비(약) 🌦️',
                53: '이슬비(중) 🌦️',
                55: '이슬비(강) 🌦️',
                61: '비(약) 🌧️',
                63: '비(중) 🌧️',
                65: '비(강) 🌧️',
                71: '눈(약) 🌨️',
                73: '눈(중) 🌨️',
                75: '눈(강) 🌨️',
                80: '소나기(약) 🌧️',
                81: '소나기(중) 🌧️',
                82: '소나기(강) 🌧️',
                95: '뇌우 ⛈️',
                96: '뇌우+우박(약) ⛈️',
                99: '뇌우+우박(강) ⛈️'
            }

            const getWeatherText = (code: number) =>
                weatherDescription[code] ?? `알 수 없음 (${code})`

            const c = data.current
            const lines: string[] = [
                `📍 위치: ${data.latitude}°N, ${data.longitude}°E (${data.timezone})`,
                ``,
                `🌡️ 현재 날씨 (${c.time})`,
                `  날씨: ${getWeatherText(c.weather_code)}`,
                `  기온: ${c.temperature_2m}${data.current_units.temperature_2m}`,
                `  습도: ${c.relative_humidity_2m}${data.current_units.relative_humidity_2m}`,
                `  풍속: ${c.wind_speed_10m}${data.current_units.wind_speed_10m} (${c.wind_direction_10m}°)`,
                `  강수량: ${c.precipitation}${data.current_units.precipitation}`,
                ``,
                `📅 ${forecastDays}일 예보`
            ]

            const d = data.daily
            for (let i = 0; i < d.time.length; i++) {
                lines.push(
                    `  ${d.time[i]} | ${getWeatherText(d.weather_code[i])} | ${d.temperature_2m_min[i]}~${d.temperature_2m_max[i]}${data.daily_units.temperature_2m_max} | 강수 ${d.precipitation_sum[i]}${data.daily_units.precipitation_sum} | 최대풍속 ${d.wind_speed_10m_max[i]}${data.daily_units.wind_speed_10m_max}`
                )
            }

            const text = lines.join('\n')

            return {
                content: [{ type: 'text' as const, text }],
                structuredContent: {
                    content: [{ type: 'text' as const, text }]
                }
            }
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error)
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `오류: 날씨 정보 조회 실패 - ${msg}`
                    }
                ],
                structuredContent: {
                    content: [
                        {
                            type: 'text' as const,
                            text: `오류: 날씨 정보 조회 실패 - ${msg}`
                        }
                    ]
                }
            }
        }
    }
)

server.registerTool(
    'generate-image',
    {
        description:
            '텍스트 프롬프트를 입력하면 HuggingFace FLUX.1-schnell 모델로 이미지를 생성합니다.',
        inputSchema: z.object({
            prompt: z.string().describe('이미지 생성 프롬프트'),
            num_inference_steps: z
                .number()
                .int()
                .min(1)
                .max(10)
                .optional()
                .default(4)
                .describe('추론 스텝 수 (1~10, 기본값: 4)')
        })
    },
    async ({ prompt, num_inference_steps }) => {
        const token = process.env.HF_TOKEN
        if (!token) {
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: '오류: HF_TOKEN 환경변수가 설정되지 않았습니다. HuggingFace API 토큰을 HF_TOKEN 환경변수로 설정해주세요.'
                    }
                ]
            }
        }

        try {
            const client = new InferenceClient(token)
            const image = await client.textToImage(
                {
                    provider: 'together',
                    model: 'black-forest-labs/FLUX.1-schnell',
                    inputs: prompt,
                    parameters: { num_inference_steps }
                },
                { outputType: 'blob' }
            )

            const arrayBuffer = await image.arrayBuffer()
            const base64 = Buffer.from(arrayBuffer).toString('base64')

            return {
                content: [
                    {
                        type: 'image' as const,
                        data: base64,
                        mimeType: 'image/png'
                    }
                ]
            }
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error)
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `오류: 이미지 생성 실패 - ${msg}`
                    }
                ]
            }
        }
    }
)

server
    .connect(new StdioServerTransport())
    .catch(console.error)
    .then(() => {
        console.log('MCP server started')
    })
