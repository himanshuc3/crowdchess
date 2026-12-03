import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { BotAccountResponseSchema, GetSessionResponseSchema, ListSessionsResponseSchema } from '@crowdchess/contracts'
import { PrismaService } from '../prisma/prisma.service.js'
import { startTestApp, testConfig, type TestApp } from './test-app.js'

let lichess: MockLichess
let apps: TestApp[] = []

beforeEach(async () => {
  lichess = await MockLichess.start()
})
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close()
  await lichess.close()
})

async function start(withBot = true) {
  const app = await startTestApp({ config: testConfig(withBot ? { LICHESS_BOT_TOKEN: lichess.token, LICHESS_BASE_URL: lichess.url } : {}) })
  apps.push(app)
  const login = await request(app.url).post('/api/auth/dev-login').send({ displayName: 'Streamer', lichessUsername: 'streamer' }).expect(200)
  return { app, auth: { Authorization: `Bearer ${login.body.token}` } }
}

describe('what a session records about itself', () => {
  it('keeps the stream title the streamer chose, cleaned, and returns it everywhere a session is returned', async () => {
    const { app, auth } = await start()
    const created = await request(app.url)
      .post('/api/sessions')
      .set(auth)
      .send({ mode: 'DEMOCRACY', youtubeBroadcastId: 'live1', youtubeBroadcastTitle: '  Chess​ with   chat — Sunday night  ' })
      .expect(201)
    const id = created.body.session.id as string

    const one = GetSessionResponseSchema.parse((await request(app.url).get(`/api/sessions/${id}`).set(auth).expect(200)).body)
    expect(one.session.youtubeBroadcastTitle).toBe('Chess with chat — Sunday night') // zero-width removed, spaces collapsed
    const list = ListSessionsResponseSchema.parse((await request(app.url).get('/api/sessions').set(auth).expect(200)).body)
    expect(list.sessions[0].youtubeBroadcastTitle).toBe('Chess with chat — Sunday night')
  })

  it('has no title when none was given or it is blank, and refuses an absurdly long one', async () => {
    const { app, auth } = await start()
    const plain = await request(app.url).post('/api/sessions').set(auth).send({ mode: 'DEMOCRACY' }).expect(201)
    const blank = await request(app.url).post('/api/sessions').set(auth).send({ mode: 'DEMOCRACY', youtubeBroadcastTitle: '   ' }).expect(201)
    for (const r of [plain, blank]) {
      const got = GetSessionResponseSchema.parse((await request(app.url).get(`/api/sessions/${r.body.session.id}`).set(auth).expect(200)).body)
      expect(got.session.youtubeBroadcastTitle).toBeNull()
    }
    await request(app.url).post('/api/sessions').set(auth).send({ mode: 'DEMOCRACY', youtubeBroadcastTitle: 'x'.repeat(151) }).expect(400)
  })

  it('records when the session was first started, once: not at creation, and not again on resume', async () => {
    const { app, auth } = await start()
    const id = (await request(app.url).post('/api/sessions').set(auth).send({ mode: 'DEMOCRACY', settings: { streamerLichessUsername: 'streamer' } }).expect(201)).body.session.id as string
    const read = async () => GetSessionResponseSchema.parse((await request(app.url).get(`/api/sessions/${id}`).set(auth).expect(200)).body).session

    expect((await read()).startedAt).toBeNull()

    const before = Date.now()
    await request(app.url).post(`/api/sessions/${id}/start`).set(auth).expect(200)
    const started = (await read()).startedAt
    expect(started).not.toBeNull()
    expect(new Date(started!).getTime()).toBeGreaterThanOrEqual(before - 1000)

    await request(app.url).post(`/api/sessions/${id}/pause`).set(auth).expect(200)
    await request(app.url).post(`/api/sessions/${id}/resume`).set(auth)
    expect((await read()).startedAt).toBe(started) // unchanged

    // It is stored on the row, so a list shows it too.
    const row = await app.app.get(PrismaService).session.findUnique({ where: { id } })
    expect(row?.startedAt?.toISOString()).toBe(started)
  })
})

describe('GET /api/lichess/bot', () => {
  it('tells the streamer which account to challenge', async () => {
    const { app, auth } = await start()
    const res = await request(app.url).get('/api/lichess/bot').set(auth).expect(200)
    expect(BotAccountResponseSchema.parse(res.body).username).toBeTruthy()
    // still answers on a second ask (it is remembered after the first)
    expect((await request(app.url).get('/api/lichess/bot').set(auth).expect(200)).body).toEqual(res.body)
  })

  it('answers with no username when no bot is configured', async () => {
    const { app, auth } = await start(false)
    expect((await request(app.url).get('/api/lichess/bot').set(auth).expect(200)).body).toEqual({ username: null })
  })

  it('needs a signed-in user', async () => {
    const { app } = await start()
    await request(app.url).get('/api/lichess/bot').expect(401)
  })
})
