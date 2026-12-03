import { Writable } from 'node:stream'
import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { PrismaService } from '../prisma/prisma.service.js'
import { TokenCipher } from '../security/token-cipher.js'
import { startTestApp, testConfig } from './test-app.js'

// One app in this file on purpose: the logger's output stream is fixed by the first app in a process.
const ENCRYPTION_KEY = 'e'.repeat(40)

describe('what reaches the logs and the responses', () => {
  it('never lets a token, secret or one-time OAuth value out while the whole connect flow runs', async () => {
    const mock = await MockYoutube.start()
    const written: string[] = []
    const logStream = new Writable({ write: (chunk, _enc, done) => (written.push(String(chunk)), done()) })
    const server = await startTestApp({
      config: testConfig({
        YOUTUBE_CLIENT_ID: mock.clientId,
        YOUTUBE_CLIENT_SECRET: mock.clientSecret,
        YOUTUBE_REDIRECT_URI: 'http://localhost:3001/api/youtube/callback',
        YOUTUBE_API_BASE_URL: mock.url,
        YOUTUBE_TOKEN_URL: mock.tokenUrl,
        ENCRYPTION_KEY,
      }),
      logLevel: 'debug',
      logStream,
    })
    try {
      const login = await request(server.url).post('/api/auth/dev-login').send({ displayName: 'YT', lichessUsername: 'streamer' }).expect(200)
      const auth = { Authorization: `Bearer ${login.body.token}` }
      const responses: string[] = [JSON.stringify(login.body)]
      const connect = await request(server.url).post('/api/youtube/connect').set(auth)
      responses.push(JSON.stringify(connect.body))
      const code = mock.issueCode()
      const cb = await request(server.url).get(`/api/youtube/callback?code=${code}&state=${connect.body.state}`).set(auth)
      expect(cb.status).toBe(200)
      responses.push(JSON.stringify(cb.body))
      for (const path of ['/api/youtube/status', '/api/youtube/broadcasts', '/api/sessions', '/api/auth/me']) {
        responses.push(JSON.stringify((await request(server.url).get(path).set(auth)).body))
      }
      await request(server.url).get('/api/sessions') // an unauthenticated attempt, for the audit line

      await new Promise((r) => setTimeout(r, 200)) // request logs are written as responses finish
      const row = await server.app.get(PrismaService).youtubeConnection.findFirstOrThrow({ where: { userId: login.body.user.id } })
      const refresh = new TokenCipher(ENCRYPTION_KEY).decrypt(row.encryptedRefreshToken)
      const logs = written.join('')

      expect(logs).toContain('/api/youtube/callback') // logging was on, so what follows means something
      expect(logs).toContain('request completed')
      expect(logs).toContain('audit auth.rejected')
      expect(logs).not.toMatch(/[?&](code|state)=/) // one-time OAuth values stay out of logged URLs

      const everything = [logs, ...responses].join('\n')
      const secrets = { refresh, 'stored ciphertext': row.encryptedRefreshToken, 'client secret': mock.clientSecret, 'session token': login.body.token, 'encryption key': ENCRYPTION_KEY, 'oauth code': code, 'oauth state': connect.body.state as string }
      for (const [what, value] of Object.entries(secrets)) {
        // The session token is allowed in the sign-in response (that is how it is handed out), nowhere else.
        const haystack = what === 'session token' ? [logs, ...responses.slice(1)].join('\n') : what === 'oauth state' ? [logs, ...responses.slice(2)].join('\n') : everything
        expect(haystack, `${what} leaked`).not.toContain(value)
      }
    } finally {
      await server.close()
      await mock.close()
      logStream.end()
    }
  })
})
