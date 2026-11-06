import { describe, it, expect, afterEach } from 'vitest'
import request from 'supertest'
import { RedisService } from '../redis/redis.service.js'
import { startTestApp, testConfig, type TestApp } from './test-app.js'

let server: TestApp | undefined
afterEach(async () => {
  await server?.close()
  server = undefined
})

async function login(s: TestApp, name = 'YT') {
  const res = await request(s.url).post('/api/auth/dev-login').send({ displayName: name }).expect(200)
  return { Authorization: `Bearer ${res.body.token}` }
}

const youtubeConfig = {
  YOUTUBE_CLIENT_ID: 'client-id.apps.example',
  YOUTUBE_CLIENT_SECRET: 'client-secret',
  YOUTUBE_REDIRECT_URI: 'http://localhost:3001/api/youtube/callback',
}

describe('without YouTube credentials', () => {
  it('connect answers 503 rather than building a broken URL', async () => {
    server = await startTestApp()
    const auth = await login(server)
    await request(server.url).post('/api/youtube/connect').set(auth).expect(503)
  })
})

describe('with YouTube credentials', () => {
  it('connect returns a Google consent URL carrying a fresh state', async () => {
    server = await startTestApp({ config: testConfig(youtubeConfig) })
    const auth = await login(server)
    const res = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)

    const url = new URL(res.body.redirectUrl)
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('client_id')).toBe(youtubeConfig.YOUTUBE_CLIENT_ID)
    expect(url.searchParams.get('redirect_uri')).toBe(youtubeConfig.YOUTUBE_REDIRECT_URI)
    expect(url.searchParams.get('state')).toBe(res.body.state)
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(JSON.stringify(res.body)).not.toContain(youtubeConfig.YOUTUBE_CLIENT_SECRET)

    const second = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)
    expect(second.body.state).not.toBe(res.body.state)
  })

  it('callback rejects an unknown state, then accepts a real one exactly once', async () => {
    server = await startTestApp({ config: testConfig(youtubeConfig) })
    const auth = await login(server)
    const { body } = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)

    await request(server.url).get('/api/youtube/callback?code=abc&state=forged').set(auth).expect(400)
    // Valid state: passes CSRF, then reaches the not-yet-built token exchange.
    await request(server.url).get(`/api/youtube/callback?code=abc&state=${body.state}`).set(auth).expect(501)
    // The state was consumed, so replaying it fails.
    await request(server.url).get(`/api/youtube/callback?code=abc&state=${body.state}`).set(auth).expect(400)
  })

  it('callback rejects a state issued to a different user', async () => {
    server = await startTestApp({ config: testConfig(youtubeConfig) })
    const alice = await login(server, 'alice')
    const mallory = await login(server, 'mallory')
    const { body } = await request(server.url).post('/api/youtube/connect').set(alice).expect(200)
    await request(server.url).get(`/api/youtube/callback?code=abc&state=${body.state}`).set(mallory).expect(400)
  })

  it('stores state with an expiry', async () => {
    server = await startTestApp({ config: testConfig(youtubeConfig) })
    const auth = await login(server)
    const { body } = await request(server.url).post('/api/youtube/connect').set(auth).expect(200)
    const redis = server.app.get(RedisService).client
    const ttl = await redis.ttl(`crowdchess:youtube:oauth-state:${body.state}`)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(600)
  })

  it('validates callback query parameters', async () => {
    server = await startTestApp({ config: testConfig(youtubeConfig) })
    const auth = await login(server)
    await request(server.url).get('/api/youtube/callback').set(auth).expect(400)
    await request(server.url).get('/api/youtube/callback?code=abc').set(auth).expect(400)
    await request(server.url).get('/api/youtube/callback?state=abc').set(auth).expect(400)
  })

  it('broadcasts is not implemented until the YouTube adapter exists', async () => {
    server = await startTestApp({ config: testConfig(youtubeConfig) })
    const auth = await login(server)
    await request(server.url).get('/api/youtube/broadcasts').set(auth).expect(501)
  })
})
