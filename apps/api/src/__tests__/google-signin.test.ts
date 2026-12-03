import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { MockYoutube, type MockGoogleIdentity } from '@crowdchess/adapters-youtube/testing'
import { MeResponseSchema, YouTubeStatusResponseSchema } from '@crowdchess/contracts'
import { PrismaService } from '../prisma/prisma.service.js'
import { AuditService } from '../security/audit.service.js'
import { startTestApp, testConfig, type TestApp } from './test-app.js'

const REDIRECT = 'http://localhost:3000/oauth/google'
let youtube: MockYoutube
let app: TestApp

beforeAll(async () => {
  youtube = await MockYoutube.start()
  app = await startTestApp({
    config: testConfig({
      YOUTUBE_CLIENT_ID: youtube.clientId,
      YOUTUBE_CLIENT_SECRET: youtube.clientSecret,
      YOUTUBE_REDIRECT_URI: 'http://localhost:3000/oauth/youtube',
      GOOGLE_SIGNIN_REDIRECT_URI: REDIRECT,
      YOUTUBE_API_BASE_URL: youtube.url,
      YOUTUBE_TOKEN_URL: youtube.tokenUrl,
      ENCRYPTION_KEY: 'k'.repeat(40),
    }),
    rateLimits: { auth: { limit: 1000, windowMs: 60_000 } },
  })
})

afterAll(async () => {
  await app.close()
  await youtube.close()
})

const cookiesOf = (res: request.Response) => ((res.headers['set-cookie'] as unknown as string[]) ?? []).map((c) => c.split(';')[0])
const cookie = (res: request.Response, name: string) => cookiesOf(res).find((c) => c.startsWith(`${name}=`))

/** Starts sign-in as a browser would: the consent URL, and the state cookie the API sets. */
async function start() {
  const res = await request(app.url).post('/api/auth/google').expect(200)
  const url = new URL(res.body.redirectUrl)
  return { url, state: url.searchParams.get('state')!, stateCookie: cookie(res, 'cc_signin')!, raw: res }
}

/** The whole sign-in: consent as `identity`, then the callback in the same browser. */
async function signIn(identity: MockGoogleIdentity) {
  const { state, stateCookie } = await start()
  const res = await request(app.url).get('/api/auth/google/callback').query({ code: youtube.issueCode({ identity }), state }).set('Cookie', stateCookie).expect(200)
  return { user: MeResponseSchema.parse(res.body).user, session: cookie(res, 'cc_session')!, res }
}

const sub = () => `google-${randomUUID()}`

describe('Google sign-in', () => {
  it('asks Google for the account and read-only YouTube access in one consent', async () => {
    const { url, state, raw } = await start()
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: youtube.clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      scope: 'openid email profile https://www.googleapis.com/auth/youtube.readonly',
      access_type: 'offline',
      prompt: 'consent',
    })
    expect(state.length).toBeGreaterThanOrEqual(32)
    expect(url.toString()).not.toContain(youtube.clientSecret)
    const stateCookie = (raw.headers['set-cookie'] as unknown as string[])[0]
    expect(stateCookie).toMatch(/HttpOnly/i)
    expect(stateCookie).toMatch(/SameSite=Lax/i)
  })

  it('signs in, sets the session cookie, and connects the YouTube channel in the same step', async () => {
    const id = sub()
    const { user, session, res } = await signIn({ sub: id, email: 'ada@example.com', name: 'Ada Lovelace' })
    expect(user).toMatchObject({ displayName: 'Ada Lovelace', lichessUsername: null })
    expect((res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('cc_session='))).toMatch(/HttpOnly/i)
    expect(youtube.tokenRedirectUris.at(-1)).toBe(REDIRECT) // the code is exchanged with the redirect it was issued for
    // The cookie alone is a signed-in browser.
    const me = await request(app.url).get('/api/auth/me').set('Cookie', session).expect(200)
    expect(me.body.user.id).toBe(user.id)
    const status = YouTubeStatusResponseSchema.parse((await request(app.url).get('/api/youtube/status').set('Cookie', session).expect(200)).body)
    expect(status).toMatchObject({ connected: true, channelId: youtube.channelId })
    // The stored account, and the refresh token is not stored in the clear.
    const prisma = app.app.get(PrismaService)
    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ googleSub: id, email: 'ada@example.com' })
    const connection = await prisma.youtubeConnection.findFirstOrThrow({ where: { userId: user.id } })
    expect(connection.encryptedRefreshToken).not.toMatch(/^1\/\//)
  })

  it('gives the same person the same user every time, and someone else another', async () => {
    const id = sub()
    const first = await signIn({ sub: id, email: 'grace@example.com', name: 'Grace' })
    const again = await signIn({ sub: id, email: 'grace.hopper@example.com', name: 'Grace Hopper' })
    expect(again.user.id).toBe(first.user.id)
    expect(again.user.displayName).toBe('Grace Hopper') // kept up to date with the Google account
    const prisma = app.app.get(PrismaService)
    expect(await prisma.user.count({ where: { googleSub: id } })).toBe(1)
    const other = await signIn({ sub: sub(), name: 'Someone else' })
    expect(other.user.id).not.toBe(first.user.id)
  })

  it('names the user after the email when Google gives no name', async () => {
    const { user } = await signIn({ sub: sub(), email: 'nameless@example.com' })
    expect(user.displayName).toBe('nameless')
  })

  it('refuses a state that is reused, unknown, or from another browser', async () => {
    const audit = vi.spyOn(app.app.get(AuditService), 'record')
    // Reused: the state works once.
    const { state, stateCookie } = await start()
    await request(app.url).get('/api/auth/google/callback').query({ code: youtube.issueCode({ identity: { sub: sub() } }), state }).set('Cookie', stateCookie).expect(200)
    await request(app.url).get('/api/auth/google/callback').query({ code: youtube.issueCode({ identity: { sub: sub() } }), state }).set('Cookie', stateCookie).expect(400)
    // Unknown: a state the API never issued, even with a matching cookie.
    await request(app.url).get('/api/auth/google/callback').query({ code: youtube.issueCode({ identity: { sub: sub() } }), state: 'made-up' }).set('Cookie', 'cc_signin=made-up').expect(400)
    // Another browser: a real state, but no sign-in was started here (login CSRF).
    const victim = await start()
    const forged = await request(app.url).get('/api/auth/google/callback').query({ code: youtube.issueCode({ identity: { sub: sub() } }), state: victim.state })
    expect(forged.status).toBe(400)
    expect(cookie(forged, 'cc_session')).toBeUndefined()
    expect(audit).toHaveBeenCalledWith('oauth.state_invalid', expect.objectContaining({ flow: 'signin' }))
    audit.mockRestore()
  })

  it('refuses a code Google does not accept, and a consent that did not sign anyone in', async () => {
    const bad = await start()
    await request(app.url).get('/api/auth/google/callback').query({ code: 'not-a-code', state: bad.state }).set('Cookie', bad.stateCookie).expect(400)
    const noIdentity = await start()
    const res = await request(app.url).get('/api/auth/google/callback').query({ code: youtube.issueCode(), state: noIdentity.state }).set('Cookie', noIdentity.stateCookie)
    expect(res.status).toBe(400)
    expect(cookie(res, 'cc_session')).toBeUndefined()
  })

  it('validates the callback query', async () => {
    await request(app.url).get('/api/auth/google/callback').expect(400)
    await request(app.url).get('/api/auth/google/callback').query({ code: 'x' }).expect(400)
  })

  it('says sign-in is not available when Google is not configured', async () => {
    const bare = await startTestApp()
    try {
      await request(bare.url).post('/api/auth/google').expect(503)
    } finally {
      await bare.close()
    }
  })
})
