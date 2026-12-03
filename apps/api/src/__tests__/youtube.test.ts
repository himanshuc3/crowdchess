import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { PrismaService } from '../prisma/prisma.service.js'
import { RedisService } from '../redis/redis.service.js'
import { TokenCipher } from '../security/token-cipher.js'
import { startTestApp, testConfig, type TestApp } from './test-app.js'

const ENCRYPTION_KEY = 'e'.repeat(40)
let mock: MockYoutube
let server: TestApp | undefined

beforeEach(async () => {
  mock = await MockYoutube.start()
})
afterEach(async () => {
  await server?.close()
  server = undefined
  await mock.close()
})

const youtubeConfig = (overrides: Record<string, string | undefined> = {}) =>
  testConfig({
    YOUTUBE_CLIENT_ID: mock.clientId,
    YOUTUBE_CLIENT_SECRET: mock.clientSecret,
    YOUTUBE_REDIRECT_URI: 'http://localhost:3001/api/youtube/callback',
    YOUTUBE_API_BASE_URL: mock.url,
    YOUTUBE_TOKEN_URL: mock.tokenUrl,
    ENCRYPTION_KEY,
    ...overrides,
  })

async function login(s: TestApp, name = 'YT') {
  const res = await request(s.url).post('/api/auth/dev-login').send({ displayName: name, lichessUsername: 'streamer' }).expect(200)
  return { auth: { Authorization: `Bearer ${res.body.token}` }, userId: res.body.user.id as string }
}

/** connect → callback, returning what the callback answered. */
async function connectChannel(s: TestApp, auth: { Authorization: string }) {
  const { body } = await request(s.url).post('/api/youtube/connect').set(auth).expect(200)
  return request(s.url).get(`/api/youtube/callback?code=${mock.issueCode()}&state=${body.state}`).set(auth)
}

describe('without YouTube credentials', () => {
  it('connect answers 503 rather than building a broken URL', async () => {
    server = await startTestApp()
    const { auth } = await login(server)
    await request(server.url).post('/api/youtube/connect').set(auth).expect(503)
    await request(server.url).get('/api/youtube/broadcasts').set(auth).expect(503)
  })
})

describe('connect', () => {
  it('returns a Google consent URL carrying a fresh state, and never the client secret', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server)
    const res = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)

    const url = new URL(res.body.redirectUrl)
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('client_id')).toBe(mock.clientId)
    expect(url.searchParams.get('state')).toBe(res.body.state)
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(JSON.stringify(res.body)).not.toContain(mock.clientSecret)

    const second = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)
    expect(second.body.state).not.toBe(res.body.state)
    const ttl = await server.app.get(RedisService).client.ttl(`crowdchess:youtube:oauth-state:${res.body.state}`)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(600)
  })
})

describe('callback', () => {
  it('stores the channel with an encrypted refresh token, and works end to end', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth, userId } = await login(server)
    const res = await connectChannel(server, auth).then((r) => (expect(r.status).toBe(200), r))
    expect(res.body).toEqual({ success: true, channelId: mock.channelId })

    const row = await server.app.get(PrismaService).youtubeConnection.findFirstOrThrow({ where: { userId } })
    expect(row).toMatchObject({ channelId: mock.channelId, status: 'ACTIVE' })
    expect(row.scopes).toEqual(['https://www.googleapis.com/auth/youtube.readonly'])
    expect(row.encryptedRefreshToken).not.toMatch(/^1\/\//) // not the plaintext Google token
    expect(new TokenCipher(ENCRYPTION_KEY).decrypt(row.encryptedRefreshToken)).toMatch(/^1\/\//)
    expect(JSON.stringify(res.body)).not.toMatch(/1\/\/|ya29/)
  })

  it('reconnecting the same channel updates the row instead of adding another', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth, userId } = await login(server)
    await connectChannel(server, auth).then((r) => expect(r.status).toBe(200))
    await connectChannel(server, auth).then((r) => expect(r.status).toBe(200))
    expect(await server.app.get(PrismaService).youtubeConnection.count({ where: { userId } })).toBe(1)
  })

  it('rejects an unknown state, then a replayed one, and a state issued to another user', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server, 'alice')
    const { auth: mallory } = await login(server, 'mallory')
    const { body } = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)

    await request(server.url).get(`/api/youtube/callback?code=${mock.issueCode()}&state=forged`).set(auth).expect(400)
    await request(server.url).get(`/api/youtube/callback?code=${mock.issueCode()}&state=${body.state}`).set(mallory).expect(400)
    // Mallory's attempt consumed the state, so even Alice cannot use it any more.
    await request(server.url).get(`/api/youtube/callback?code=${mock.issueCode()}&state=${body.state}`).set(auth).expect(400)
  })

  it('answers 400 when Google rejects the code, without echoing it', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server)
    const { body } = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)
    const res = await request(server.url).get(`/api/youtube/callback?code=bad-code-xyz&state=${body.state}`).set(auth).expect(400)
    expect(JSON.stringify(res.body)).not.toContain('bad-code-xyz')
  })

  it('answers 503 when Google is down', async () => {
    server = await startTestApp({ config: youtubeConfig({ YOUTUBE_TOKEN_URL: 'http://127.0.0.1:1/token' }) })
    const { auth } = await login(server)
    const { body } = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)
    await request(server.url).get(`/api/youtube/callback?code=abc&state=${body.state}`).set(auth).expect(503)
  })

  it('needs ENCRYPTION_KEY, so it never stores a token in the clear', async () => {
    server = await startTestApp({ config: youtubeConfig({ ENCRYPTION_KEY: undefined }) })
    const { auth, userId } = await login(server)
    const { body } = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)
    await request(server.url).get(`/api/youtube/callback?code=${mock.issueCode()}&state=${body.state}`).set(auth).expect(503)
    expect(await server.app.get(PrismaService).youtubeConnection.count({ where: { userId } })).toBe(0)
  })

  it('validates query parameters', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server)
    await request(server.url).get('/api/youtube/callback').set(auth).expect(400)
    await request(server.url).get('/api/youtube/callback?code=abc').set(auth).expect(400)
    await request(server.url).get('/api/youtube/callback?state=abc').set(auth).expect(400)
  })
})

describe('broadcasts', () => {
  it('lists active and upcoming broadcasts of the connected channel, hiding finished ones', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server)
    await connectChannel(server, auth)
    mock.addBroadcast({ id: 'live1', title: 'Chess vs chat', lifeCycleStatus: 'live' })
    mock.addBroadcast({ id: 'soon', lifeCycleStatus: 'ready' })
    mock.addBroadcast({ id: 'old', lifeCycleStatus: 'complete' })

    const res = await request(server.url).get('/api/youtube/broadcasts').set(auth).expect(200)
    expect(res.body.broadcasts.map((b: { id: string; status: string }) => [b.id, b.status])).toEqual([['live1', 'active'], ['soon', 'upcoming']])
    expect(res.body.broadcasts[0]).toMatchObject({ title: 'Chess vs chat', liveChatId: 'chat-live1' })
  })

  it('answers 409 if no channel is connected', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server)
    await request(server.url).get('/api/youtube/broadcasts').set(auth).expect(409)
  })

  it('does not show one streamer another’s channel', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth: owner } = await login(server, 'owner')
    const { auth: other } = await login(server, 'other')
    await connectChannel(server, owner)
    await request(server.url).get('/api/youtube/broadcasts').set(other).expect(409)
  })

  it('marks the connection REVOKED and asks to reconnect when Google no longer honours the token', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth, userId } = await login(server)
    await connectChannel(server, auth)
    mock.expireAccessTokens()
    mock.revokeRefreshTokens()

    await request(server.url).get('/api/youtube/broadcasts').set(auth).expect(401)
    expect((await server.app.get(PrismaService).youtubeConnection.findFirstOrThrow({ where: { userId } })).status).toBe('REVOKED')
    await request(server.url).get('/api/youtube/broadcasts').set(auth).expect(409) // now just "connect first"
  })

  it('answers 503 on a rate limit', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server)
    await connectChannel(server, auth)
    mock.failNext(1, 403, { reason: 'rateLimitExceeded' })
    await request(server.url).get('/api/youtube/broadcasts').set(auth).expect(503)
  })
})

describe('status', () => {
  it('reports no connection before the streamer connects', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server)
    const res = await request(server.url).get('/api/youtube/status').set(auth).expect(200)
    expect(res.body).toEqual({ connected: false, channelId: null, channelTitle: null })
  })

  it('reports the connected channel with its name', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server)
    await connectChannel(server, auth)
    const res = await request(server.url).get('/api/youtube/status').set(auth).expect(200)
    expect(res.body).toEqual({ connected: true, channelId: mock.channelId, channelTitle: mock.channelTitle })
    expect(JSON.stringify(res.body)).not.toMatch(/1\/\/|ya29/) // never tokens
  })

  it('still reports the connection, without a name, when YouTube cannot be asked', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth } = await login(server)
    await connectChannel(server, auth)
    mock.failNext(1, 503)
    const res = await request(server.url).get('/api/youtube/status').set(auth).expect(200)
    expect(res.body).toEqual({ connected: true, channelId: mock.channelId, channelTitle: null })
  })

  it('does not show one streamer another’s connection, and needs sign-in', async () => {
    server = await startTestApp({ config: youtubeConfig() })
    const { auth: owner } = await login(server, 'owner')
    const { auth: other } = await login(server, 'other')
    await connectChannel(server, owner)
    expect((await request(server.url).get('/api/youtube/status').set(other).expect(200)).body.connected).toBe(false)
    await request(server.url).get('/api/youtube/status').expect(401)
  })

  it('works when YouTube is not configured at all', async () => {
    server = await startTestApp()
    const { auth } = await login(server)
    expect((await request(server.url).get('/api/youtube/status').set(auth).expect(200)).body.connected).toBe(false)
  })
})
