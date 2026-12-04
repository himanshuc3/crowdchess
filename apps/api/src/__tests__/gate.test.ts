import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { GATE_COOKIE, GateService, safeNext } from '../gate/gate.service.js'
import { AuditService } from '../security/audit.service.js'
import { idleLichessAdapter, productionConfig, startTestApp, testConfig, type TestApp } from './test-app.js'

const USER = 'mikhail_tal'
const PASSWORD = 'sacrifice-the-knight-1960'
let app: TestApp

beforeAll(async () => {
  app = await startTestApp({ config: testConfig({ GATE_USER: USER, GATE_PASSWORD: PASSWORD }), rateLimits: { auth: { limit: 1000, windowMs: 60_000 } } })
})
afterAll(async () => {
  await app.close()
})

const cookieOf = (res: request.Response) => ((res.headers['set-cookie'] as unknown as string[]) ?? []).find((c) => c.startsWith(`${GATE_COOKIE}=`))
const enter = (fields: Record<string, string>) => request(app.url).post('/gate').type('form').send(fields)
/** What Caddy asks for each request: the original method and URI, and the browser's cookies. */
const check = (uri: string, cookie?: string, method = 'GET') => {
  const r = request(app.url).get('/api/gate/check').set('X-Forwarded-Uri', uri).set('X-Forwarded-Method', method)
  return cookie ? r.set('Cookie', cookie) : r
}

describe('the gate page', () => {
  it('asks for the username and password, and remembers where to go next', async () => {
    const res = await request(app.url).get('/gate').query({ next: '/dashboard/abc?x=1' }).expect(200)
    expect(res.headers['content-type']).toMatch(/text\/html/)
    expect(res.headers['content-security-policy']).toContain("form-action 'self'")
    expect(res.headers['content-security-policy']).not.toContain('script-src')
    expect(res.text).toContain('name="username"')
    expect(res.text).toContain('type="password"')
    expect(res.text).toContain('value="/dashboard/abc?x=1"')
  })

  it('lets the right username and password in with a 30-day HttpOnly cookie, and goes where it was going', async () => {
    const res = await enter({ username: USER, password: PASSWORD, next: '/sessions' }).expect(303)
    expect(res.headers.location).toBe('/sessions')
    const cookie = cookieOf(res)!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Lax/i)
    expect(cookie).toMatch(/Max-Age=2592000/)
    expect(cookie).not.toMatch(/Secure/i) // only in production
    expect(cookie).not.toContain(PASSWORD)
  })

  it('refuses a wrong password or username, says so, and records it', async () => {
    const audit = vi.spyOn(app.app.get(AuditService), 'record')
    for (const fields of [{ username: USER, password: 'nope' }, { username: 'capablanca', password: PASSWORD }, { username: '', password: '' }]) {
      const res = await enter(fields)
      expect(res.status).toBe(401)
      expect(cookieOf(res)).toBeUndefined()
      expect(res.text).toContain('do not match')
    }
    expect(audit).toHaveBeenCalledWith('gate.failed', expect.objectContaining({ ip: expect.any(String) }))
    audit.mockRestore()
  })

  it('works from a browser already signed in with Google, whose form post carries `Origin: null`', async () => {
    // What Chrome sends for a plain form post from a page with Referrer-Policy: no-referrer.
    const login = await request(app.url).post('/api/auth/dev-login').send({ displayName: 'Signed in' }).expect(200)
    const session = `cc_session=${login.body.token as string}`
    const res = await request(app.url).post('/gate').type('form').set('Cookie', session).set('Origin', 'null').send({ username: USER, password: PASSWORD, next: '/sessions' })
    expect(res.status).toBe(303)
    expect(res.headers.location).toBe('/sessions')
    expect(cookieOf(res)).toBeDefined()
    // Every other state-changing request from that origin is still refused.
    const elsewhere = await request(app.url).post('/api/sessions').set('Cookie', session).set('Origin', 'null').send({ mode: 'DEMOCRACY' })
    expect(elsewhere.status).toBe(403)
  })

  it('escapes what it echoes back', async () => {
    const res = await request(app.url).get('/gate').query({ next: '/x"><script>alert(1)</script>' }).expect(200)
    expect(res.text).not.toContain('<script>alert(1)</script>')
    expect(res.text).toContain('&quot;&gt;&lt;script&gt;')
  })

  it('limits guessing', async () => {
    const limited = await startTestApp({ config: testConfig({ GATE_USER: USER, GATE_PASSWORD: PASSWORD }), rateLimits: { auth: { limit: 3, windowMs: 60_000 } } })
    try {
      for (let i = 0; i < 3; i++) await request(limited.url).post('/gate').type('form').send({ username: USER, password: `guess-${i}` }).expect(401)
      expect((await request(limited.url).post('/gate').type('form').send({ username: USER, password: PASSWORD })).status).toBe(429)
    } finally {
      await limited.close()
    }
  })
})

describe('the check Caddy makes for each request', () => {
  it('lets a request with a valid cookie through, for pages and API calls alike', async () => {
    const cookie = cookieOf(await enter({ username: USER, password: PASSWORD }))!.split(';')[0]
    await check('/', cookie).expect(200)
    await check('/api/sessions', cookie).expect(200)
    await check('/oauth/google?code=c&state=s', cookie).expect(200)
  })

  it('sends a page request without the cookie to the gate, and back to the page afterwards', async () => {
    const res = await check('/dashboard/42?tab=moves').expect(302)
    expect(res.headers.location).toBe(`/gate?next=${encodeURIComponent('/dashboard/42?tab=moves')}`)
  })

  it('answers an API call or a form without the cookie with a 401, not a redirect', async () => {
    expect((await check('/api/auth/me')).status).toBe(401)
    expect((await check('/api/sessions', undefined, 'POST')).status).toBe(401)
  })

  it('refuses a tampered, expired or foreign cookie', async () => {
    const gate = app.app.get(GateService)
    const good = gate.issue()
    const [exp, sig] = good.split('.')
    await check('/', `${GATE_COOKIE}=${Number(exp) + 1}.${sig}`).expect(302) // longer life, same signature
    await check('/', `${GATE_COOKIE}=${exp}.${sig.slice(0, -2)}xx`).expect(302)
    await check('/', `${GATE_COOKIE}=${gate.issue(Date.now() - 31 * 24 * 3600 * 1000)}`).expect(302) // issued 31 days ago
    await check('/', `${GATE_COOKIE}=garbage`).expect(302)
    // A cookie from a server with another password is worthless here.
    const other = new GateService(testConfig({ GATE_USER: USER, GATE_PASSWORD: 'a-different-password-1' }))
    await check('/', `${GATE_COOKIE}=${other.issue()}`).expect(302)
  })

  it('ends every cookie when the password changes', async () => {
    const before = new GateService(testConfig({ GATE_USER: USER, GATE_PASSWORD: PASSWORD }))
    const after = new GateService(testConfig({ GATE_USER: USER, GATE_PASSWORD: `${PASSWORD}-new` }))
    expect(before.verify(before.issue())).toBe(true)
    expect(after.verify(before.issue())).toBe(false)
  })

  it('is not counted against anyone’s request allowance', async () => {
    const limited = await startTestApp({ config: testConfig({ GATE_USER: USER, GATE_PASSWORD: PASSWORD }), rateLimits: { default: { limit: 2, windowMs: 60_000 } } })
    try {
      for (let i = 0; i < 5; i++) expect((await request(limited.url).get('/api/gate/check').set('X-Forwarded-Uri', '/')).status).toBe(302)
    } finally {
      await limited.close()
    }
  })
})

describe('without a gate configured', () => {
  it('has no gate page, and refuses the check rather than letting everyone in', async () => {
    const bare = await startTestApp()
    try {
      await request(bare.url).get('/gate').expect(404)
      await request(bare.url).post('/gate').type('form').send({ username: 'x', password: 'y' }).expect(404)
      await request(bare.url).get('/api/gate/check').expect(503)
    } finally {
      await bare.close()
    }
  })
})

describe('in production', () => {
  it('makes the cookie Secure', async () => {
    const prod = await startTestApp({ config: productionConfig({ GATE_USER: USER, GATE_PASSWORD: PASSWORD }), orchestrator: { adapter: idleLichessAdapter } })
    try {
      const res = await request(prod.url).post('/gate').type('form').send({ username: USER, password: PASSWORD }).expect(303)
      expect(cookieOf(res)).toMatch(/; Secure/i)
    } finally {
      await prod.close()
    }
  })
})

describe('safeNext', () => {
  it.each([
    ['/sessions', '/sessions'],
    ['/dashboard/1?x=2', '/dashboard/1?x=2'],
    ['https://evil.example/', '/'],
    ['//evil.example/', '/'],
    ['/\\evil.example', '/'],
    ['/gate?next=/x', '/'],
    ['', '/'],
    [undefined, '/'],
  ])('%j → %j', (input, expected) => {
    expect(safeNext(input)).toBe(expected)
  })
})
