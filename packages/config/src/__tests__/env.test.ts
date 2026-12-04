import { describe, it, expect } from 'vitest'
import { ConfigError, loadConfig } from '../index.js'

const VALID = {
  DATABASE_URL: 'postgresql://crowdchess:crowdchess@localhost:5432/crowdchess',
  REDIS_URL: 'redis://localhost:6379',
}

function issuesFor(env: Record<string, string | undefined>) {
  try {
    loadConfig(env)
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError)
    return (err as ConfigError).issues
  }
  throw new Error('expected loadConfig to throw')
}

describe('loadConfig', () => {
  it('accepts the minimum required variables and applies defaults', () => {
    const config = loadConfig(VALID)
    expect(config.DATABASE_URL).toBe(VALID.DATABASE_URL)
    expect(config.REDIS_URL).toBe(VALID.REDIS_URL)
    expect(config.PORT).toBe(3001)
    expect(config.NODE_ENV).toBe('development')
    expect(config.LICHESS_BOT_TOKEN).toBeUndefined()
  })

  it('accepts the values in .env.example', () => {
    const config = loadConfig({
      ...VALID,
      LICHESS_BOT_TOKEN: 'your_lichess_bot_api_token',
      YOUTUBE_CLIENT_ID: 'your_youtube_client_id',
      YOUTUBE_CLIENT_SECRET: 'your_youtube_client_secret',
      YOUTUBE_REDIRECT_URI: 'http://localhost:3001/api/youtube/callback',
      ENCRYPTION_KEY: 'your_32_byte_encryption_key',
      JWT_SECRET: 'your_jwt_secret',
      PORT: '3001',
    })
    expect(config.PORT).toBe(3001)
    expect(config.LICHESS_BOT_TOKEN).toBe('your_lichess_bot_api_token')
  })

  it('accepts postgres:// and rediss:// URLs', () => {
    const config = loadConfig({
      DATABASE_URL: 'postgres://u:p@db.example.com:5432/app?sslmode=require',
      REDIS_URL: 'rediss://:secret@cache.example.com:6380',
    })
    expect(config.REDIS_URL).toMatch(/^rediss:/)
  })

  it('coerces PORT and NODE_ENV', () => {
    const config = loadConfig({ ...VALID, PORT: '8080', NODE_ENV: 'test' })
    expect(config.PORT).toBe(8080)
    expect(config.NODE_ENV).toBe('test')
  })

  it('rejects missing required variables, reporting all of them at once', () => {
    const issues = issuesFor({})
    expect(issues.map((i) => i.variable).sort()).toEqual(['DATABASE_URL', 'REDIS_URL'])
    expect(issues.every((i) => i.message.startsWith('is required'))).toBe(true)
  })

  it('treats empty strings as missing', () => {
    const issues = issuesFor({ DATABASE_URL: '', REDIS_URL: VALID.REDIS_URL })
    expect(issues).toEqual([{ variable: 'DATABASE_URL', message: expect.stringMatching(/^is required/) }])
    expect(loadConfig({ ...VALID, PORT: '', LICHESS_BOT_TOKEN: '' })).toMatchObject({
      PORT: 3001,
      LICHESS_BOT_TOKEN: undefined,
    })
  })

  it('rejects URLs with the wrong protocol or that are not URLs', () => {
    expect(issuesFor({ ...VALID, DATABASE_URL: 'mysql://localhost/db' })[0].variable).toBe(
      'DATABASE_URL',
    )
    expect(issuesFor({ ...VALID, REDIS_URL: 'localhost:6379' })[0].variable).toBe('REDIS_URL')
  })

  it('rejects an invalid PORT or NODE_ENV', () => {
    expect(issuesFor({ ...VALID, PORT: 'abc' })).toEqual([
      { variable: 'PORT', message: 'must be a number' },
    ])
    expect(issuesFor({ ...VALID, PORT: '70000' })).toEqual([
      { variable: 'PORT', message: 'must be at most 65535' },
    ])
    expect(issuesFor({ ...VALID, NODE_ENV: 'staging' })).toEqual([
      { variable: 'NODE_ENV', message: 'must be one of: development, test, production' },
    ])
  })

  it('never includes variable values in the error message', () => {
    const secret = 'mysql://admin:SuperSecret123@prod-db/app'
    try {
      loadConfig({
        DATABASE_URL: secret,
        REDIS_URL: 'not-a-url-with-SECRET',
        NODE_ENV: 'secret-env-SECRET',
        PORT: 'SECRET',
      })
      expect.unreachable()
    } catch (err) {
      const text = (err as Error).message + JSON.stringify((err as ConfigError).issues)
      expect(text).not.toContain('SuperSecret123')
      expect(text).not.toContain('SECRET')
      expect(text).toContain('DATABASE_URL')
    }
  })

  it('defaults to process.env', () => {
    const saved = { ...process.env }
    try {
      process.env.DATABASE_URL = VALID.DATABASE_URL
      process.env.REDIS_URL = VALID.REDIS_URL
      expect(loadConfig().REDIS_URL).toBe(VALID.REDIS_URL)
    } finally {
      process.env = saved
    }
  })

  describe('production', () => {
    const PRODUCTION = {
      ...VALID,
      NODE_ENV: 'production',
      JWT_SECRET: 'j'.repeat(32),
      ENCRYPTION_KEY: 'e'.repeat(32),
      LICHESS_BOT_TOKEN: 'lip_bot',
      LICHESS_REDIRECT_URI: 'https://crowdchess.example/oauth/lichess',
      YOUTUBE_CLIENT_ID: 'client-id',
      YOUTUBE_CLIENT_SECRET: 'client-secret',
      YOUTUBE_REDIRECT_URI: 'https://crowdchess.example/oauth/youtube',
      GOOGLE_SIGNIN_REDIRECT_URI: 'https://crowdchess.example/oauth/google',
    }
    const REQUIRED = [
      'ENCRYPTION_KEY',
      'GOOGLE_SIGNIN_REDIRECT_URI',
      'JWT_SECRET',
      'LICHESS_BOT_TOKEN',
      'LICHESS_REDIRECT_URI',
      'YOUTUBE_CLIENT_ID',
      'YOUTUBE_CLIENT_SECRET',
      'YOUTUBE_REDIRECT_URI',
    ]

    it('starts with every secret and setting in place', () => {
      expect(loadConfig(PRODUCTION).NODE_ENV).toBe('production')
    })

    it('names every missing variable at once', () => {
      const issues = issuesFor({ ...VALID, NODE_ENV: 'production' })
      expect(issues.map((i) => i.variable).sort()).toEqual(REQUIRED)
      expect(issues.every((i) => i.message === 'is required in production')).toBe(true)
    })

    it('rejects short secrets without echoing them', () => {
      const issues = issuesFor({ ...PRODUCTION, JWT_SECRET: 'SHORTSECRET', ENCRYPTION_KEY: 'SHORTKEY' })
      expect(issues.map((i) => i.variable).sort()).toEqual(['ENCRYPTION_KEY', 'JWT_SECRET'])
      expect(JSON.stringify(issues)).not.toMatch(/SHORT/)
    })

    it('requires none of them outside production', () => {
      expect(() => loadConfig({ ...VALID, NODE_ENV: 'development' })).not.toThrow()
      expect(() => loadConfig({ ...VALID, NODE_ENV: 'test' })).not.toThrow()
    })
  })

  it('needs GATE_USER with GATE_PASSWORD, and a 12+ character password in production', () => {
    expect(loadConfig(VALID).GATE_PASSWORD).toBeUndefined()
    expect(issuesFor({ ...VALID, GATE_PASSWORD: 'long-enough-password' }).map((i) => i.variable)).toEqual(['GATE_USER'])
    expect(loadConfig({ ...VALID, GATE_USER: 'mikhail_tal', GATE_PASSWORD: 'short' }).GATE_USER).toBe('mikhail_tal') // fine outside production
    const production = {
      ...VALID,
      NODE_ENV: 'production',
      JWT_SECRET: 'j'.repeat(32),
      ENCRYPTION_KEY: 'e'.repeat(32),
      LICHESS_BOT_TOKEN: 't',
      LICHESS_REDIRECT_URI: 'https://x.example/oauth/lichess',
      YOUTUBE_CLIENT_ID: 'id',
      YOUTUBE_CLIENT_SECRET: 's',
      YOUTUBE_REDIRECT_URI: 'https://x.example/oauth/youtube',
      GOOGLE_SIGNIN_REDIRECT_URI: 'https://x.example/oauth/google',
      GATE_USER: 'mikhail_tal',
    }
    const issues = issuesFor({ ...production, GATE_PASSWORD: 'SHORTPASS' })
    expect(issues.map((i) => i.variable)).toEqual(['GATE_PASSWORD'])
    expect(JSON.stringify(issues)).not.toContain('SHORTPASS')
    expect(loadConfig({ ...production, GATE_PASSWORD: 'twelve-chars-ok' }).GATE_PASSWORD).toBe('twelve-chars-ok')
  })

  it('reads ALLOW_DEV_LOGIN as a boolean, off by default', () => {
    expect(loadConfig(VALID).ALLOW_DEV_LOGIN).toBe(false)
    expect(loadConfig({ ...VALID, ALLOW_DEV_LOGIN: 'true' }).ALLOW_DEV_LOGIN).toBe(true)
    expect(issuesFor({ ...VALID, ALLOW_DEV_LOGIN: 'yes' }).map((i) => i.variable)).toEqual(['ALLOW_DEV_LOGIN'])
  })

  it('reads TRUST_PROXY as a hop count', () => {
    expect(loadConfig(VALID).TRUST_PROXY).toBeUndefined()
    expect(loadConfig({ ...VALID, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1)
    expect(issuesFor({ ...VALID, TRUST_PROXY: 'everything' }).map((i) => i.variable)).toEqual(['TRUST_PROXY'])
  })

  it('accepts an optional LICHESS_BASE_URL and rejects a non-URL', () => {
    expect(loadConfig(VALID).LICHESS_BASE_URL).toBeUndefined()
    expect(loadConfig({ ...VALID, LICHESS_BASE_URL: 'http://127.0.0.1:9999' }).LICHESS_BASE_URL).toBe('http://127.0.0.1:9999')
    expect(issuesFor({ ...VALID, LICHESS_BASE_URL: 'not a url' }).map((i) => i.variable)).toContain('LICHESS_BASE_URL')
  })
})
