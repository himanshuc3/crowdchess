import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { Redis } from 'ioredis'
import { ListSessionsResponseSchema } from '@crowdchess/contracts'
import { AuditService } from '../security/audit.service.js'
import { RedisRateLimiter } from '../security/redis-rate-limiter.js'
import { sanitizeDisplayName } from '../security/sanitize.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { sessionCookieOptions } from '../auth/auth.service.js'
import { idleLichessAdapter, productionConfig, startTestApp, testConfig, type TestApp } from './test-app.js'

const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379')
const apps: TestApp[] = []
afterEach(async () => {
  for (const a of apps.splice(0)) await a.close()
  vi.restoreAllMocks()
})

async function start(options: Parameters<typeof startTestApp>[0] = {}) {
  const app = await startTestApp({ ...options, rateLimitPrefix: `test:rl:${randomUUID()}:` })
  apps.push(app)
  return app
}
const login = async (app: TestApp, name = 'Streamer') => {
  const res = await request(app.url).post('/api/auth/dev-login').send({ displayName: name, lichessUsername: 'streamer' }).expect(200)
  return { token: res.body.token as string, userId: res.body.user.id as string, cookie: res.headers['set-cookie'] as unknown as string[] }
}

describe('RedisRateLimiter', () => {
  let limiter: RedisRateLimiter
  let t: number
  beforeEach(() => {
    t = 1_000_000
    limiter = new RedisRateLimiter(redis, `test:rl:${randomUUID()}:`, () => t)
  })

  it('allows up to the limit in the window, then refuses with a retry time', async () => {
    for (let i = 0; i < 3; i++) expect(await limiter.hit('k', 3, 1000)).toEqual({ allowed: true })
    const refused = await limiter.hit('k', 3, 1000)
    expect(refused).toEqual({ allowed: false, retryAfterMs: 1000 })
    t += 400
    expect(await limiter.hit('k', 3, 1000)).toEqual({ allowed: false, retryAfterMs: 600 })
  })

  it('slides: old hits fall out of the window one by one', async () => {
    await limiter.hit('k', 2, 1000) // t0
    t += 600
    await limiter.hit('k', 2, 1000) // t0+600
    t += 500 // the first hit is now 1100ms old
    expect(await limiter.hit('k', 2, 1000)).toEqual({ allowed: true })
    expect((await limiter.hit('k', 2, 1000)).allowed).toBe(false)
  })

  it('keeps keys apart, and a refused attempt does not extend the wait', async () => {
    await limiter.hit('a', 1, 1000)
    expect((await limiter.hit('a', 1, 1000)).allowed).toBe(false)
    expect((await limiter.hit('b', 1, 1000)).allowed).toBe(true)
    t += 1001
    expect((await limiter.hit('a', 1, 1000)).allowed).toBe(true)
  })

  it('never lets concurrent callers exceed the limit', async () => {
    const results = await Promise.all(Array.from({ length: 50 }, () => limiter.hit('race', 10, 5000)))
    expect(results.filter((r) => r.allowed)).toHaveLength(10)
  })
})

describe('sanitizeDisplayName', () => {
  it('removes control, zero-width and direction-override characters and collapses spaces', () => {
    expect(sanitizeDisplayName('  Al\u0000ice‮  the​   Great\n')).toBe('Alice the Great')
  })
  it('truncates', () => {
    expect(sanitizeDisplayName('x'.repeat(500))).toHaveLength(64)
  })
})

describe('AuditService', () => {
  it('drops credential-looking fields and truncates long values', () => {
    const lines: string[] = []
    const audit = new AuditService()
    vi.spyOn((audit as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation((m: string) => void lines.push(m))
    audit.record('x', { userId: 'u1', token: 'SECRET', refreshToken: 'SECRET', authorization: 'Bearer SECRET', code: 'SECRET', state: 'SECRET', note: 'n'.repeat(500) })
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('SECRET')
    expect(lines[0]).toContain('"userId":"u1"')
    expect(lines[0].length).toBeLessThan(300)
  })
})

describe('authentication and ownership', () => {
  it('rejects unauthenticated access to protected routes, and audits it', async () => {
    const app = await start()
    const audit = app.app.get(AuditService)
    const spy = vi.spyOn(audit, 'record')
    for (const [method, path] of [['get', '/api/sessions'], ['post', '/api/sessions'], ['get', '/api/youtube/status'], ['post', '/api/youtube/connect'], ['get', '/api/auth/me']] as const) {
      const res = await request(app.url)[method](path).send({})
      expect(res.status, `${method} ${path}`).toBe(401)
    }
    expect(spy).toHaveBeenCalledWith('auth.rejected', expect.objectContaining({ path: '/api/sessions' }))
    const forged = await request(app.url).get('/api/sessions').set('Authorization', 'Bearer not.a.token')
    expect(forged.status).toBe(401)
  })

  it('treats another streamer’s session as not found, and audits the attempt', async () => {
    const app = await start()
    const a = await login(app, 'A')
    const b = await login(app, 'B')
    const { body } = await request(app.url).post('/api/sessions').set('Authorization', `Bearer ${a.token}`).send({ mode: 'DEMOCRACY' }).expect(201)
    const spy = vi.spyOn(app.app.get(AuditService), 'record')
    for (const [method, path] of [['get', ''], ['post', '/start'], ['post', '/pause'], ['post', '/stop'], ['post', '/resume']] as const) {
      const res = await request(app.url)[method](`/api/sessions/${body.session.id}${path}`).set('Authorization', `Bearer ${b.token}`)
      expect(res.status, path).toBe(404)
    }
    expect(spy).toHaveBeenCalledWith('session.access_denied', { userId: b.userId, sessionId: body.session.id })
    expect((await request(app.url).get(`/api/sessions/${body.session.id}`).set('Authorization', `Bearer ${a.token}`)).status).toBe(200)
  })
})

describe('listing sessions', () => {
  it('returns only the signed-in streamer’s sessions, newest first, in the shape the contract says', async () => {
    const app = await start()
    const me = await login(app, 'Me')
    const other = await login(app, 'Someone else')
    const create = async (token: string, mode: string) =>
      (await request(app.url).post('/api/sessions').set('Authorization', `Bearer ${token}`).send({ mode }).expect(201)).body.session.id as string
    const first = await create(me.token, 'DEMOCRACY')
    const second = await create(me.token, 'CHAOS')
    await create(other.token, 'BATTLE_ROYALE')

    const res = await request(app.url).get('/api/sessions').set('Authorization', `Bearer ${me.token}`).expect(200)
    const parsed = ListSessionsResponseSchema.parse(res.body) // the web app parses with the same schema
    expect(parsed.sessions.map((s) => s.id)).toEqual([second, first])
    expect(parsed.sessions.every((s) => s.streamerUserId === me.userId)).toBe(true)

    const empty = await login(app, 'Nobody yet')
    expect((await request(app.url).get('/api/sessions').set('Authorization', `Bearer ${empty.token}`).expect(200)).body).toEqual({ sessions: [] })
  })
})

describe('request rate limiting', () => {
  it('refuses requests over the limit with 429 and Retry-After, per caller', async () => {
    const app = await start({ rateLimits: { auth: { limit: 3, windowMs: 60_000 } } })
    const spy = vi.spyOn(app.app.get(AuditService), 'record')
    for (let i = 0; i < 3; i++) await request(app.url).post('/api/auth/dev-login').send({ displayName: `S${i}` }).expect(200)
    const refused = await request(app.url).post('/api/auth/dev-login').send({ displayName: 'S4' })
    expect(refused.status).toBe(429)
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0)
    expect(refused.body.message).toMatch(/try again in/)
    expect(spy).toHaveBeenCalledWith('rate_limit.exceeded', expect.objectContaining({ policy: 'auth' }))
  })

  it('behind a trusted proxy, limits each client address separately', async () => {
    const app = await start({ config: testConfig({ TRUST_PROXY: '1' }), rateLimits: { auth: { limit: 2, windowMs: 60_000 } } })
    const from = (ip: string) => request(app.url).post('/api/auth/logout').set('X-Forwarded-For', ip)
    expect((await from('203.0.113.1')).status).toBe(200)
    expect((await from('203.0.113.1')).status).toBe(200)
    expect((await from('203.0.113.1')).status).toBe(429)
    expect((await from('203.0.113.2')).status).toBe(200) // another client behind the same proxy
  })

  it('without TRUST_PROXY, ignores X-Forwarded-For (a client cannot pick its own bucket)', async () => {
    const app = await start({ rateLimits: { auth: { limit: 2, windowMs: 60_000 } } })
    const from = (ip: string) => request(app.url).post('/api/auth/logout').set('X-Forwarded-For', ip)
    expect((await from('203.0.113.1')).status).toBe(200)
    expect((await from('203.0.113.2')).status).toBe(200)
    expect((await from('203.0.113.3')).status).toBe(429)
  })

  it('limits each signed-in user separately from others', async () => {
    const app = await start({ rateLimits: { control: { limit: 2, windowMs: 60_000 } } })
    const a = await login(app, 'A')
    const b = await login(app, 'B')
    const make = (t: string) => request(app.url).post('/api/sessions').set('Authorization', `Bearer ${t}`).send({ mode: 'DEMOCRACY' })
    expect((await make(a.token)).status).toBe(201)
    expect((await make(a.token)).status).toBe(201)
    expect((await make(a.token)).status).toBe(429)
    expect((await make(b.token)).status).toBe(201) // someone else's allowance is untouched
  })
})

describe('session cookie', () => {
  const cookieOf = (res: request.Response) => ((res.headers['set-cookie'] as unknown as string[]) ?? [])[0] ?? ''

  it('is Secure in production, set and cleared with the same attributes', async () => {
    const app = await start({ config: productionConfig(), orchestrator: { adapter: idleLichessAdapter } })
    const cleared = cookieOf(await request(app.url).post('/api/auth/logout').expect(200))
    expect(cleared).toMatch(/cc_session=;/)
    expect(cleared).toMatch(/; Secure/i)
    expect(cleared).toMatch(/HttpOnly/i)
    expect(cleared).toMatch(/SameSite=Lax/i)
    expect(sessionCookieOptions(productionConfig())).toMatchObject({ secure: true, httpOnly: true, sameSite: 'lax', path: '/' })
  })

  it('is not Secure in development, where the dashboard runs over plain http://localhost', async () => {
    const app = await start()
    const set = (await login(app)).cookie[0]
    expect(set).toMatch(/cc_session=/)
    expect(set).not.toMatch(/Secure/i)
  })
})

describe('CSRF protection', () => {
  it('refuses a state-changing request carried only by the cookie from a foreign origin', async () => {
    const app = await start()
    const { cookie, token } = await login(app)
    const session = cookie.map((c) => c.split(';')[0]).join('; ')
    const spy = vi.spyOn(app.app.get(AuditService), 'record')

    const foreign = await request(app.url).post('/api/sessions').set('Cookie', session).set('Origin', 'https://evil.example').send({ mode: 'DEMOCRACY' })
    expect(foreign.status).toBe(403)
    expect(spy).toHaveBeenCalledWith('csrf.blocked', expect.objectContaining({ origin: 'https://evil.example' }))

    const noOrigin = await request(app.url).post('/api/sessions').set('Cookie', session).send({ mode: 'DEMOCRACY' })
    expect(noOrigin.status).toBe(403)

    // Our own dashboard works, reads work from anywhere (they change nothing), and so does an explicit bearer token.
    const own = await request(app.url).post('/api/sessions').set('Cookie', session).set('Origin', 'http://localhost:3000').send({ mode: 'DEMOCRACY' })
    expect(own.status).toBe(201)
    expect((await request(app.url).get('/api/sessions').set('Cookie', session).set('Origin', 'https://evil.example')).status).toBe(200)
    expect((await request(app.url).post('/api/sessions').set('Authorization', `Bearer ${token}`).set('Origin', 'https://evil.example').send({ mode: 'DEMOCRACY' })).status).toBe(201)
  })

  it('sets the session cookie HttpOnly and SameSite=Lax', async () => {
    const app = await start()
    const { cookie } = await login(app)
    expect(cookie[0]).toMatch(/HttpOnly/i)
    expect(cookie[0]).toMatch(/SameSite=Lax/i)
  })
})

describe('signing out', () => {
  it('clears the session cookie, and works with or without a valid session', async () => {
    const app = await start()
    const { cookie } = await login(app)
    const signedIn = await request(app.url).post('/api/auth/logout').set('Cookie', cookie).set('Origin', 'http://localhost:3000').expect(200)
    expect(signedIn.body).toEqual({ ok: true })
    const cleared = (signedIn.headers['set-cookie'] as unknown as string[]).join(';')
    expect(cleared).toMatch(/cc_session=;/)
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/)

    // Nobody signed in (or the token expired): still fine, nothing to leak.
    await request(app.url).post('/api/auth/logout').expect(200)
  })

  it('is audited without carrying any credential', async () => {
    const app = await start()
    const record = vi.spyOn(app.app.get(AuditService), 'record')
    await request(app.url).post('/api/auth/logout').expect(200)
    expect(record).toHaveBeenCalledWith('auth.logout', {})
  })
})

describe('OAuth state', () => {
  it('refuses a callback with an unknown, replayed or another user’s state', async () => {
    const app = await start({ config: testConfig({ YOUTUBE_CLIENT_ID: 'id', YOUTUBE_CLIENT_SECRET: 's', YOUTUBE_REDIRECT_URI: 'http://localhost:3000/oauth/youtube', ENCRYPTION_KEY: 'k'.repeat(40) }) })
    const a = await login(app, 'A')
    const b = await login(app, 'B')
    const spy = vi.spyOn(app.app.get(AuditService), 'record')
    const { body } = await request(app.url).post('/api/youtube/connect').set('Authorization', `Bearer ${a.token}`).expect(200)

    const unknown = await request(app.url).get('/api/youtube/callback?code=abc&state=nope').set('Authorization', `Bearer ${a.token}`)
    expect(unknown.status).toBe(400)
    const stolen = await request(app.url).get(`/api/youtube/callback?code=abc&state=${body.state}`).set('Authorization', `Bearer ${b.token}`)
    expect(stolen.status).toBe(400) // B cannot complete A's flow...
    const replay = await request(app.url).get(`/api/youtube/callback?code=abc&state=${body.state}`).set('Authorization', `Bearer ${a.token}`)
    expect(replay.status).toBe(400) // ...and the state was used up by the attempt
    expect(spy).toHaveBeenCalledWith('oauth.state_invalid', expect.anything())
  })
})

describe('headers and errors', () => {
  it('sends hardening headers, does not advertise the framework, and refuses oversized bodies', async () => {
    const app = await start()
    const res = await request(app.url).get('/api/health')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-frame-options']).toBe('DENY')
    expect(res.headers['content-security-policy']).toContain("default-src 'none'")
    expect(res.headers['x-powered-by']).toBeUndefined()
    const big = await request(app.url).post('/api/auth/dev-login').send({ displayName: 'x'.repeat(200_000) })
    expect(big.status).toBe(413)
  })

  it('does not leak internals in error responses', async () => {
    const app = await start()
    const { token } = await login(app)
    vi.spyOn(app.app.get(PrismaService).session, 'findMany').mockRejectedValue(new Error('connection to postgres://user:hunter2@db failed'))
    const res = await request(app.url).get('/api/sessions').set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(500)
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|postgres|stack/i)
  })
})
