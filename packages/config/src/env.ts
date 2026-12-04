import { z } from 'zod'

/** Unset and empty variables are treated the same, since `.env` files often contain `KEY=`. */
const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value)

const urlWithProtocol = (protocols: readonly string[], example: string) =>
  z.preprocess(
    emptyToUndefined,
    z
      .string({ required_error: `is required (e.g. ${example})` })
      .refine((value) => protocols.includes(protocolOf(value)), {
        message: `must be a URL starting with ${protocols.map((p) => `${p}//`).join(' or ')}`,
      }),
  )

const optionalString = z.preprocess(emptyToUndefined, z.string().optional())

export const EnvSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['development', 'test', 'production']).default('development'),
  ),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(3001)),

  DATABASE_URL: urlWithProtocol(
    ['postgresql:', 'postgres:'],
    'postgresql://crowdchess:crowdchess@localhost:5432/crowdchess',
  ),
  REDIS_URL: urlWithProtocol(['redis:', 'rediss:'], 'redis://localhost:6379'),

  // Optional in development so the app can run with only some integrations set up; production
  // requires the ones it cannot work without (see PRODUCTION_REQUIRED below).
  LICHESS_BOT_TOKEN: optionalString,
  /** Override for tests and local mock servers; defaults to https://lichess.org. */
  LICHESS_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  /** Where Lichess sends the browser after the streamer proves their account (a page of the web app). */
  LICHESS_REDIRECT_URI: z.preprocess(emptyToUndefined, z.string().url().optional()),
  /** Lichess needs no app registration: any identifier works. Defaults to "crowdchess". */
  LICHESS_OAUTH_CLIENT_ID: optionalString,
  /** Override for tests; defaults to https://lichess.org/oauth. */
  LICHESS_OAUTH_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  YOUTUBE_CLIENT_ID: optionalString,
  YOUTUBE_CLIENT_SECRET: optionalString,
  YOUTUBE_REDIRECT_URI: optionalString,
  /** Where Google sends the browser after sign-in (a page of the web app). Same Google client as YouTube. */
  GOOGLE_SIGNIN_REDIRECT_URI: z.preprocess(emptyToUndefined, z.string().url().optional()),
  /** Overrides for tests and local mock servers. Default to Google's endpoints. */
  YOUTUBE_API_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  YOUTUBE_TOKEN_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  ENCRYPTION_KEY: optionalString,
  /** Browser origins allowed to call the API with the session cookie (comma-separated). Defaults to http://localhost:3000. */
  CORS_ORIGINS: optionalString,
  JWT_SECRET: optionalString,
  /** "true" enables the development sign-in. Never honoured in production. */
  ALLOW_DEV_LOGIN: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true'),
  /**
   * The shared password gate in front of the whole site (production behind Caddy). Unset: no gate.
   * Visitors enter GATE_USER and GATE_PASSWORD once on /gate and get a signed cookie for 30 days.
   */
  GATE_USER: optionalString,
  GATE_PASSWORD: optionalString,
  /** How many reverse proxies sit in front of the API (1 behind the bundled nginx). Unset: trust none. */
  TRUST_PROXY: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).max(10).optional()),
}).superRefine((env, ctx) => {
  if (env.GATE_PASSWORD && !env.GATE_USER) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['GATE_USER'], message: 'is required when GATE_PASSWORD is set' })
  if (env.NODE_ENV !== 'production') return
  if (env.GATE_PASSWORD && env.GATE_PASSWORD.length < 12) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['GATE_PASSWORD'], message: 'must be at least 12 characters in production' })
  for (const variable of PRODUCTION_REQUIRED) {
    if (!env[variable]) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [variable], message: 'is required in production' })
  }
  for (const variable of ['JWT_SECRET', 'ENCRYPTION_KEY'] as const) {
    const value = env[variable]
    if (value && value.length < 32) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [variable], message: 'must be at least 32 characters in production' })
  }
})

/** Without these, production cannot sign anyone in, store tokens safely, or play. */
const PRODUCTION_REQUIRED = [
  'JWT_SECRET',
  'ENCRYPTION_KEY',
  'LICHESS_BOT_TOKEN',
  'LICHESS_REDIRECT_URI',
  'YOUTUBE_CLIENT_ID',
  'YOUTUBE_CLIENT_SECRET',
  'YOUTUBE_REDIRECT_URI',
  'GOOGLE_SIGNIN_REDIRECT_URI',
] as const

export type Config = z.infer<typeof EnvSchema>

export interface ConfigIssue {
  variable: string
  message: string
}

/** Thrown when the environment is invalid. Lists variable names only, never their values. */
export class ConfigError extends Error {
  constructor(public readonly issues: ConfigIssue[]) {
    super(
      `Invalid environment configuration:\n${issues
        .map((i) => `  - ${i.variable} ${i.message}`)
        .join('\n')}`,
    )
    this.name = 'ConfigError'
  }
}

/**
 * Validates environment variables and returns typed config.
 * Defaults to `process.env`; pass an object to validate something else (e.g. in tests).
 * Throws ConfigError listing every problem at once.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = EnvSchema.safeParse(env)
  if (result.success) return result.data
  throw new ConfigError(
    result.error.issues.map((issue) => ({
      variable: String(issue.path[0] ?? '(root)'),
      message: messageFor(issue),
    })),
  )
}

/** Builds a message that never echoes the received value (Zod's defaults sometimes do). */
function messageFor(issue: z.ZodIssue): string {
  switch (issue.code) {
    case z.ZodIssueCode.invalid_type:
      if (issue.received === 'undefined') {
        return issue.message.startsWith('is required') ? issue.message : 'is required'
      }
      return `must be a ${issue.expected}`
    case z.ZodIssueCode.invalid_enum_value:
      return `must be one of: ${issue.options.join(', ')}`
    case z.ZodIssueCode.too_small:
      return `must be at least ${String(issue.minimum)}`
    case z.ZodIssueCode.too_big:
      return `must be at most ${String(issue.maximum)}`
    case z.ZodIssueCode.custom:
      return issue.message
    default:
      return 'is invalid'
  }
}

function protocolOf(value: string): string {
  try {
    return new URL(value).protocol
  } catch {
    return ''
  }
}
