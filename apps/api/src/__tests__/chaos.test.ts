import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import WebSocket from 'ws'
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { WSEventSchema, type WSEvent } from '@crowdchess/contracts'
import { PrismaService } from '../prisma/prisma.service.js'
import { startTestApp, testConfig, type TestApp } from './test-app.js'

let lichess: MockLichess
let youtube: MockYoutube
let apps: TestApp[] = []
let sockets: WebSocket[] = []
const CHAT = 'chat-live1'

beforeEach(async () => {
  lichess = await MockLichess.start()
  youtube = await MockYoutube.start({ pollingIntervalMillis: 10 })
  youtube.addBroadcast({ id: 'live1' })
})
afterEach(async () => {
  for (const ws of sockets) ws.close()
  sockets = []
  for (const app of apps) await app.close()
  apps = []
  await lichess.close()
  await youtube.close()
})

async function startApp() {
  const app = await startTestApp({
    config: testConfig({
      LICHESS_BOT_TOKEN: lichess.token,
      LICHESS_BASE_URL: lichess.url,
      YOUTUBE_CLIENT_ID: youtube.clientId,
      YOUTUBE_CLIENT_SECRET: youtube.clientSecret,
      YOUTUBE_REDIRECT_URI: 'http://localhost:3001/api/youtube/callback',
      YOUTUBE_API_BASE_URL: youtube.url,
      YOUTUBE_TOKEN_URL: youtube.tokenUrl,
      ENCRYPTION_KEY: 'k'.repeat(40),
    }),
    orchestrator: {
      retryDelayMs: 50,
      clientOptions: { maxRetries: 0 },
      adapterOptions: { backoff: { baseMs: 5, maxMs: 20, jitter: 0 } },
      ingestion: {
        stream: { minIntervalMs: 10, maxConsecutiveFailures: 2, backoff: { baseMs: 5, maxMs: 10 } },
        publishIntervalMs: 30,
        dedupPrefix: `test:dedup:${randomUUID()}:`,
      },
    },
  })
  apps.push(app)
  return app
}

interface Streamer {
  app: TestApp
  token: string
  auth: { Authorization: string }
}

async function signIn(app: TestApp): Promise<Streamer> {
  const res = await request(app.url).post('/api/auth/dev-login').send({ displayName: 'Streamer', lichessUsername: 'streamer' }).expect(200)
  const auth = { Authorization: `Bearer ${res.body.token}` }
  const { body } = await request(app.url).post('/api/youtube/connect').set(auth).expect(200)
  await request(app.url).get(`/api/youtube/callback?code=${youtube.issueCode()}&state=${body.state}`).set(auth).expect(200)
  return { app, token: res.body.token, auth }
}

async function createSession(s: Streamer, settings: object = {}, mode: 'DEMOCRACY' | 'BATTLE_ROYALE' | 'CHAOS' = 'CHAOS') {
  await s.app.app.get(PrismaService).session.deleteMany({ where: { status: 'WAITING_FOR_LICHESS_CHALLENGE' } })
  const res = await request(s.app.url)
    .post('/api/sessions')
    .set(s.auth)
    .send({
      mode,
      youtubeBroadcastId: 'live1',
      settings: { streamerLichessUsername: 'streamer', roundDurationSeconds: 2, gracePeriodSeconds: 1, ...settings },
    })
    .expect(201)
  return res.body.session.id as string
}

const statusOf = async (s: Streamer, id: string) => (await request(s.app.url).get(`/api/sessions/${id}`).set(s.auth)).body.session?.status as string
const waitForStatus = (s: Streamer, id: string, status: string, timeout = 5000) =>
  vi.waitFor(async () => expect(await statusOf(s, id)).toBe(status), { timeout, interval: 25 })
const prisma = (s: Streamer) => s.app.app.get(PrismaService)

async function reachAudienceRound(s: Streamer, sessionId: string) {
  await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
  await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
  await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
  lichess.sendChallenge('game1')
  await waitForStatus(s, sessionId, 'STREAMER_TURN')
  lichess.playStreamerMove('game1', 'e2e4')
  await waitForStatus(s, sessionId, 'AUDIENCE_TURN')
  const game = await prisma(s).game.findFirstOrThrow({ where: { sessionId } })
  return vi.waitFor(() => prisma(s).round.findFirstOrThrow({ where: { gameId: game.id, status: 'OPEN' } }), { timeout: 3000 })
}

function listen(s: Streamer, sessionId: string) {
  const events: WSEvent[] = []
  const ws = new WebSocket(s.app.wsUrl, { headers: { Cookie: `cc_session=${s.token}` } })
  sockets.push(ws)
  ws.on('message', (data) => {
    const m = JSON.parse(data.toString())
    if (m.type) events.push(WSEventSchema.parse(m))
  })
  const ready = new Promise<void>((resolve) =>
    ws.on('open', () => {
      ws.send(JSON.stringify({ event: 'subscribe', data: { sessionId } }))
      setTimeout(resolve, 100)
    }),
  )
  return { events, ready }
}

const say = (text: string, viewer: string) => youtube.addMessage(CHAT, { text, authorChannelId: viewer, authorDisplayName: viewer })
const lastTally = (events: WSEvent[]) => {
  const update = [...events].reverse().find((e) => e.type === 'round.updated')
  return update?.type === 'round.updated' ? Object.fromEntries(update.candidates.map((c) => [c.san, c.submissionCount])) : undefined
}


/** Waits for the audience round to be open, then has each viewer say their move. */
async function audienceSays(s: Streamer, sessionId: string, proposals: [viewer: string, text: string][]) {
  await vi.waitFor(async () => {
    const res = await request(s.app.url).get(`/api/sessions/${sessionId}`).set(s.auth)
    expect(res.body.round?.status).toBe('OPEN')
  }, { timeout: 5000 })
  for (const [viewer, text] of proposals) youtube.addMessage(CHAT, { text, authorChannelId: `UC${viewer}`, authorDisplayName: viewer })
}

async function startGame(s: Streamer, sessionId: string) {
  await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
  await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
  await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
  lichess.sendChallenge('game1')
  await waitForStatus(s, sessionId, 'STREAMER_TURN')
}
const streamerPlays = async (s: Streamer, sessionId: string, uci: string, _round: number) => {
  lichess.playStreamerMove('game1', uci)
  await waitForStatus(s, sessionId, 'AUDIENCE_TURN')
}


describe('Chaos over a game', () => {
  it('plays one of the moves viewers proposed, picked at random, and records how', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    await startGame(s, sessionId)
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await audienceSays(s, sessionId, [['alice', 'e5'], ['bob', 'Nf6'], ['carol', 'c5']])
    await vi.waitFor(() => expect(lichess.botMoves).toHaveLength(1), { timeout: 8000 })
    expect(['game1:e7e5', 'game1:g8f6', 'game1:c7c5']).toContain(lichess.botMoves[0])
    await waitForStatus(s, sessionId, 'STREAMER_TURN')

    const game = await prisma(s).game.findFirstOrThrow({ where: { sessionId } })
    const round = await prisma(s).round.findFirstOrThrow({ where: { gameId: game.id } })
    expect(round).toMatchObject({ mode: 'CHAOS', status: 'CONFIRMED' })
    expect(round.resultJson).toMatchObject({ reason: expect.stringMatching(/picked at random from 3 moves; every move equally likely/) })
  })

  it('does not score anyone: Chaos has no leaderboard', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    await startGame(s, sessionId)
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await audienceSays(s, sessionId, [['alice', 'e5']])
    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:e7e5']), { timeout: 8000 })
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    expect(await prisma(s).score.count({ where: { sessionId } })).toBe(0)
    expect((await request(s.app.url).get(`/api/sessions/${sessionId}`).set(s.auth)).body.leaderboard).toEqual([])
  })

  it('weighted mode is read from the session settings and used', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { chaosWeighting: 'WEIGHTED' })
    expect((await request(s.app.url).get(`/api/sessions/${sessionId}`).set(s.auth)).body.session.settings.chaosWeighting).toBe('WEIGHTED')
    await startGame(s, sessionId)
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await audienceSays(s, sessionId, [['alice', 'e5'], ['bob', 'e5'], ['carol', 'e5'], ['dan', 'Nf6']])
    await vi.waitFor(() => expect(lichess.botMoves).toHaveLength(1), { timeout: 8000 })
    const game = await prisma(s).game.findFirstOrThrow({ where: { sessionId } })
    const round = await prisma(s).round.findFirstOrThrow({ where: { gameId: game.id } })
    expect(round.resultJson).toMatchObject({ reason: expect.stringMatching(/weighted by viewers \(up to 3 each\)/) })
  })

  it('keeps the contract: chaosWeighting defaults to uniform and rejects other values', async () => {
    const s = await signIn(await startApp())
    const ok = await request(s.app.url).post('/api/sessions').set(s.auth).send({ mode: 'CHAOS' }).expect(201)
    expect(ok.body.session.settings.chaosWeighting).toBe('UNIFORM')
    await request(s.app.url).post('/api/sessions').set(s.auth).send({ mode: 'CHAOS', settings: { chaosWeighting: 'RIGGED' } }).expect(400)
  })

  it('with nobody proposing, the bot plays its own move rather than leaving the game stuck', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { roundDurationSeconds: 1, gracePeriodSeconds: 1 })
    await startGame(s, sessionId)
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await vi.waitFor(() => expect(lichess.botMoves).toHaveLength(1), { timeout: 8000 })
  })
})
