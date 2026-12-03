import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import WebSocket from 'ws'
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { WSEventSchema, type WSEvent } from '@crowdchess/contracts'
import { ScoreService } from '@crowdchess/game-core'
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

async function createSession(s: Streamer, settings: object = {}, mode: 'DEMOCRACY' | 'BATTLE_ROYALE' = 'BATTLE_ROYALE') {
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


const board = (events: WSEvent[]) => {
  const last = [...events].reverse().find((e) => e.type === 'leaderboard.updated')
  return last?.type === 'leaderboard.updated' ? last.entries.map((e) => [e.viewerDisplayName, e.points, e.rank]) : undefined
}
const leaderboardEvents = (events: WSEvent[]) => events.filter((e) => e.type === 'leaderboard.updated')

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

describe('Battle Royale scoring over a game', () => {
  it('pays the viewers who proposed each played move, keeps the totals across rounds, and tells the dashboard', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    const ws = listen(s, sessionId)
    await ws.ready
    await startGame(s, sessionId)

    // Round 1: Nf6 has the most backers. Carol's e5 loses.
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await audienceSays(s, sessionId, [['alice', 'Nf6'], ['bob', 'Nf6'], ['carol', 'e5']])
    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:g8f6']), { timeout: 8000 })
    await vi.waitFor(() => expect(board(ws.events)).toEqual([['alice', 10, 1], ['bob', 10, 1]]), { timeout: 4000 })
    await waitForStatus(s, sessionId, 'STREAMER_TURN')

    // Round 2: alice and carol back Nc6, bob backs d6.
    await streamerPlays(s, sessionId, 'g1f3', 2)
    await audienceSays(s, sessionId, [['alice', 'Nc6'], ['carol', 'Nc6'], ['bob', 'd6']])
    await vi.waitFor(() => expect(lichess.botMoves).toHaveLength(2), { timeout: 8000 })
    expect(lichess.botMoves[1]).toBe('game1:b8c6')
    await vi.waitFor(() => expect(board(ws.events)).toEqual([['alice', 20, 1], ['bob', 10, 2], ['carol', 10, 2]]), { timeout: 4000 })

    // One leaderboard event per scored round, no more.
    expect(leaderboardEvents(ws.events)).toHaveLength(2)

    // The totals are stored, per viewer.
    const rows = await prisma(s).score.findMany({ where: { sessionId }, orderBy: { viewerId: 'asc' } })
    expect(rows.map((r) => [r.viewerId, r.viewerDisplayName, r.points])).toEqual([['UCalice', 'alice', 20], ['UCbob', 'bob', 10], ['UCcarol', 'carol', 10]])

    // …and a dashboard that reloads (or reconnects) gets the same standings over REST.
    const rest = await request(s.app.url).get(`/api/sessions/${sessionId}`).set(s.auth).expect(200)
    expect(rest.body.leaderboard.map((e: { viewerDisplayName: string; points: number; rank: number }) => [e.viewerDisplayName, e.points, e.rank])).toEqual([['alice', 20, 1], ['bob', 10, 2], ['carol', 10, 2]])
  })

  it('scores a viewer once per round however many times or ways they proposed the move', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    const ws = listen(s, sessionId)
    await ws.ready
    await startGame(s, sessionId)
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await audienceSays(s, sessionId, [['alice', 'Nf6'], ['alice', '!move Nf6'], ['alice', 'g8f6'], ['alice', 'nf6'], ['dan', 'Nf6'], ['bob', 'e5']])
    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:g8f6']), { timeout: 8000 }) // Nf6: two backers (alice once, dan) against one
    await vi.waitFor(() => expect(board(ws.events)).toEqual([['alice', 10, 1], ['dan', 10, 1]]), { timeout: 4000 }) // alice: 10, not 40
  })

  it('does not score a viewer who abandoned the winning move before the round closed', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    const ws = listen(s, sessionId)
    await ws.ready
    await startGame(s, sessionId)
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await audienceSays(s, sessionId, [['alice', 'Nf6'], ['bob', 'Nf6'], ['carol', 'Nf6'], ['bob', 'e5']])
    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:g8f6']), { timeout: 8000 })
    await vi.waitFor(() => expect(board(ws.events)).toEqual([['alice', 10, 1], ['carol', 10, 1]]), { timeout: 4000 })
  })

  it('scores nobody when nobody proposed anything and the bot played its own move', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { roundDurationSeconds: 1, gracePeriodSeconds: 1 })
    const ws = listen(s, sessionId)
    await ws.ready
    await startGame(s, sessionId)
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await vi.waitFor(() => expect(lichess.botMoves).toHaveLength(1), { timeout: 8000 })
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    await new Promise((r) => setTimeout(r, 400))
    expect(leaderboardEvents(ws.events)).toEqual([])
    expect(await prisma(s).score.count({ where: { sessionId } })).toBe(0)
  })

  it('a Democracy session scores nothing and has no leaderboard', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, {}, 'DEMOCRACY')
    const ws = listen(s, sessionId)
    await ws.ready
    await startGame(s, sessionId)
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await audienceSays(s, sessionId, [['alice', 'Nf6']])
    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:g8f6']), { timeout: 8000 })
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    await new Promise((r) => setTimeout(r, 300))
    expect(leaderboardEvents(ws.events)).toEqual([])
    const rest = await request(s.app.url).get(`/api/sessions/${sessionId}`).set(s.auth).expect(200)
    expect(rest.body.leaderboard).toEqual([])
  })

  it('if recording the points fails, the game carries on and the points are paid at the next reconcile', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    const ws = listen(s, sessionId)
    await ws.ready
    const realAward = s.app.app.get(ScoreService).awardRound.bind(s.app.app.get(ScoreService))
    let failures = 1
    vi.spyOn(s.app.app.get(ScoreService), 'awardRound').mockImplementation(async (id) => {
      if (failures-- > 0) throw new Error('database hiccup')
      return realAward(id)
    })
    await startGame(s, sessionId)
    await streamerPlays(s, sessionId, 'e2e4', 1)
    await audienceSays(s, sessionId, [['alice', 'Nf6']])
    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:g8f6']), { timeout: 8000 })
    await waitForStatus(s, sessionId, 'STREAMER_TURN') // the game was not disturbed
    expect(await prisma(s).score.count({ where: { sessionId } })).toBe(0)

    lichess.playStreamerMove('game1', 'g1f3') // the next Lichess event triggers a retry
    await vi.waitFor(() => expect(board(ws.events)).toEqual([['alice', 10, 1]]), { timeout: 5000 })
    expect(await prisma(s).score.findMany({ where: { sessionId } })).toHaveLength(1)
    expect(leaderboardEvents(ws.events)).toHaveLength(1)
  })
})
