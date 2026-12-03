import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { LichessVerifyResponseSchema, MeResponseSchema } from '@crowdchess/contracts'
import { PrismaService } from '../prisma/prisma.service.js'
import { AuditService } from '../security/audit.service.js'
import { startTestApp, testConfig, type TestApp } from './test-app.js'

const REDIRECT = 'http://localhost:3000/oauth/lichess'
let lichess: MockLichess
let app: TestApp

beforeAll(async () => {
  lichess = await MockLichess.start()
  app = await startTestApp({
    config: testConfig({ LICHESS_BOT_TOKEN: lichess.token, LICHESS_BASE_URL: lichess.url, LICHESS_REDIRECT_URI: REDIRECT }),
    orchestrator: { clientOptions: { maxRetries: 0 } },
    rateLimits: { auth: { limit: 1000, windowMs: 60_000 } },
  })
})

afterAll(async () => {
  await app.close()
  await lichess.close()
})

async function signIn(name = 'Streamer') {
  const res = await request(app.url).post('/api/auth/dev-login').send({ displayName: name }).expect(200)
  return { Authorization: `Bearer ${res.body.token as string}` }
}

/** The consent URL the API hands out, as the browser would follow it. */
async function start(auth: Record<string, string>) {
  const { redirectUrl } = LichessVerifyResponseSchema.parse((await request(app.url).post('/api/lichess/verify').set(auth).expect(200)).body)
  const url = new URL(redirectUrl)
  return { url, state: url.searchParams.get('state')!, challenge: url.searchParams.get('code_challenge')! }
}

/** `username` approves on Lichess, then the browser comes back with the code. */
async function approveAs(auth: Record<string, string>, username: string) {
  const { state, challenge } = await start(auth)
  const code = lichess.issueOAuthCode({ username, challenge, redirectUri: REDIRECT })
  return request(app.url).get('/api/lichess/verify/callback').query({ code, state }).set(auth)
}

describe('Lichess verification', () => {
  it('sends the streamer to Lichess with PKCE and no scope', async () => {
    const { url, state, challenge } = await start(await signIn())
    expect(url.origin + url.pathname).toBe(`${lichess.url}/oauth`)
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'crowdchess',
      redirect_uri: REDIRECT,
      code_challenge_method: 'S256',
    })
    expect(url.searchParams.has('scope')).toBe(false)
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(state.length).toBeGreaterThanOrEqual(32)
  })

  it('records the account the streamer proved, keeps no Lichess token, and /me shows it', async () => {
    const auth = await signIn()
    const revokedBefore = lichess.revokedTokens.length
    const res = await approveAs(auth, 'DrNykterstein')
    expect(res.status).toBe(200)
    expect(MeResponseSchema.parse(res.body).user.lichessUsername).toBe('DrNykterstein')
    const me = MeResponseSchema.parse((await request(app.url).get('/api/auth/me').set(auth).expect(200)).body)
    expect(me.user.lichessUsername).toBe('DrNykterstein')
    const stored = await app.app.get(PrismaService).user.findUniqueOrThrow({ where: { id: me.user.id } })
    expect(stored).toMatchObject({ lichessUserId: 'drnykterstein', lichessUsername: 'DrNykterstein' })
    expect(stored.lichessVerifiedAt).toBeInstanceOf(Date)
    // The token was used once to read the account, then revoked.
    expect(lichess.revokedTokens.length).toBe(revokedBefore + 1)
    expect(lichess.activeUserTokens).toBe(0)
    // Verifying again pre-fills the account on Lichess's login page.
    expect((await start(auth)).url.searchParams.get('username')).toBe('DrNykterstein')
  })

  it('lets the streamer switch to another account by verifying again', async () => {
    const auth = await signIn()
    expect((await approveAs(auth, 'first_account')).status).toBe(200)
    const res = await approveAs(auth, 'second_account')
    expect(res.status).toBe(200)
    expect(res.body.user.lichessUsername).toBe('second_account')
  })

  it('refuses a state that is reused, unknown, or belongs to another user', async () => {
    const audit = vi.spyOn(app.app.get(AuditService), 'record')
    const alice = await signIn('Alice')
    const mallory = await signIn('Mallory')
    // Reused.
    const once = await start(alice)
    const code = () => lichess.issueOAuthCode({ username: 'alice', challenge: once.challenge, redirectUri: REDIRECT })
    await request(app.url).get('/api/lichess/verify/callback').query({ code: code(), state: once.state }).set(alice).expect(200)
    await request(app.url).get('/api/lichess/verify/callback').query({ code: code(), state: once.state }).set(alice).expect(400)
    // Unknown.
    await request(app.url).get('/api/lichess/verify/callback').query({ code: code(), state: 'made-up' }).set(alice).expect(400)
    // Mallory's verification cannot be finished in Alice's session (and is used up by trying).
    const theirs = await start(mallory)
    const stolen = lichess.issueOAuthCode({ username: 'mallory', challenge: theirs.challenge, redirectUri: REDIRECT })
    await request(app.url).get('/api/lichess/verify/callback').query({ code: stolen, state: theirs.state }).set(alice).expect(400)
    expect((await request(app.url).get('/api/auth/me').set(alice)).body.user.lichessUsername).toBe('alice')
    expect(audit).toHaveBeenCalledWith('oauth.state_invalid', expect.objectContaining({ flow: 'lichess', reason: 'belongs to another user' }))
    audit.mockRestore()
  })

  it('refuses a code Lichess does not accept, without changing the account', async () => {
    const auth = await signIn()
    const { state } = await start(auth)
    const res = await request(app.url).get('/api/lichess/verify/callback').query({ code: 'not-a-code', state }).set(auth)
    expect(res.status).toBe(400)
    expect(res.body.message).toMatch(/did not confirm/)
    expect((await request(app.url).get('/api/auth/me').set(auth)).body.user.lichessUsername).toBeNull()
  })

  it('refuses the bot’s own account', async () => {
    const auth = await signIn()
    const res = await approveAs(auth, lichess.botId)
    expect(res.status).toBe(400)
    expect(res.body.message).toMatch(/bot’s account/)
    expect((await request(app.url).get('/api/auth/me').set(auth)).body.user.lichessUsername).toBeNull()
  })

  it('needs a signed-in streamer, and validates the callback', async () => {
    await request(app.url).post('/api/lichess/verify').expect(401)
    await request(app.url).get('/api/lichess/verify/callback?code=a&state=b').expect(401)
    await request(app.url).get('/api/lichess/verify/callback').set(await signIn()).expect(400)
  })

  it('says verification is not available when LICHESS_REDIRECT_URI is not set', async () => {
    const bare = await startTestApp()
    try {
      const res = await request(bare.url).post('/api/auth/dev-login').send({ displayName: 'x' }).expect(200)
      await request(bare.url).post('/api/lichess/verify').set('Authorization', `Bearer ${res.body.token}`).expect(503)
    } finally {
      await bare.close()
    }
  })
})
