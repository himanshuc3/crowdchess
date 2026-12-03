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

async function createSession(s: Streamer, settings: object = {}) {
  await s.app.app.get(PrismaService).session.deleteMany({ where: { status: 'WAITING_FOR_LICHESS_CHALLENGE' } })
  const res = await request(s.app.url)
    .post('/api/sessions')
    .set(s.auth)
    .send({
      mode: 'DEMOCRACY',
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

describe('the move most viewers propose wins', () => {
  it('plays the move with the most proposers, even though another was proposed first', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    const ws = listen(s, sessionId)
    await ws.ready
    const round = await reachAudienceRound(s, sessionId)

    say('e5', 'UCalice') // first proposed
    await vi.waitFor(async () => expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id } })).toBe(1))
    say('Nf6', 'UCbob')
    say('!move Nf6', 'UCcarol') // agreeing with bob is how carol adds her weight
    say('Nf6', 'UCdan')
    say('e5', 'UCerin')

    await vi.waitFor(() => expect(lastTally(ws.events)).toEqual({ e5: 2, Nf6: 3 }), { timeout: 3000 })
    expect(lichess.botMoves).toEqual([]) // still collecting

    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:g8f6']), { timeout: 5000 })
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    const stored = await prisma(s).round.findUniqueOrThrow({ where: { id: round.id } })
    expect(stored).toMatchObject({ status: 'CONFIRMED', selectedMove: 'g8f6' })
    expect(stored.resultJson).toMatchObject({ reason: expect.stringContaining('most support (3 of 5 viewers)') })
    expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id, valid: true } })).toBe(5)
  })

  it('viewers can change their minds: switching moves moves their support', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    const ws = listen(s, sessionId)
    await ws.ready
    const round = await reachAudienceRound(s, sessionId)

    say('e5', 'UCalice')
    say('e5', 'UCbob')
    await vi.waitFor(async () => expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id, valid: true } })).toBe(2))
    say('Nf6', 'UCcarol')
    await vi.waitFor(() => expect(lastTally(ws.events)).toEqual({ e5: 2, Nf6: 1 }), { timeout: 3000 })

    say('Nf6', 'UCalice') // alice switches
    say('Nf6', 'UCbob') // so does bob: nobody is left on e5
    await vi.waitFor(() => expect(lastTally(ws.events)).toEqual({ Nf6: 3 }), { timeout: 3000 })

    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:g8f6']), { timeout: 5000 })
    // one live proposal per viewer; the abandoned ones stay on record but no longer count
    expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id, valid: true } })).toBe(3)
    expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id, valid: false } })).toBe(2)
  })

  it('there is no voting: numbers and "vote" commands are just chat', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    const ws = listen(s, sessionId)
    await ws.ready
    const round = await reachAudienceRound(s, sessionId)
    say('e5', 'UCalice')
    await vi.waitFor(() => expect(lastTally(ws.events)).toEqual({ e5: 1 }), { timeout: 3000 })
    for (const text of ['2', 'vote 1', '!vote e5', '+1', '1']) say(text, 'UCbob')
    await new Promise((r) => setTimeout(r, 400))
    expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id } })).toBe(1)
    expect(await prisma(s).chatEvent.count({ where: { roundId: round.id } })).toBe(1)
    expect(lastTally(ws.events)).toEqual({ e5: 1 })
  })
})

describe('ties', () => {
  it('DETERMINISTIC settles a tie the same way: the move proposed first', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { tieBreak: 'DETERMINISTIC' })
    const round = await reachAudienceRound(s, sessionId)
    say('Nf6', 'UCalice')
    await vi.waitFor(async () => expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id } })).toBe(1))
    say('e5', 'UCbob')

    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:g8f6']), { timeout: 5000 })
    const stored = await prisma(s).round.findUniqueOrThrow({ where: { id: round.id } })
    expect(stored.resultJson).toMatchObject({ reason: expect.stringMatching(/tied at 1 viewer between 2 moves; proposed first/) })
  })

  it('RANDOM settles a tie with one of the tied moves, and says so', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { tieBreak: 'RANDOM' })
    const round = await reachAudienceRound(s, sessionId)
    say('Nf6', 'UCalice')
    say('e5', 'UCbob')

    await vi.waitFor(() => expect(lichess.botMoves).toHaveLength(1), { timeout: 5000 })
    expect(['game1:g8f6', 'game1:e7e5']).toContain(lichess.botMoves[0])
    const stored = await prisma(s).round.findUniqueOrThrow({ where: { id: round.id } })
    expect(stored.resultJson).toMatchObject({ reason: expect.stringContaining('chosen at random') })
  })
})

describe('when nobody answers', () => {
  it('extends once by the grace period, announces it, and uses a move that arrives in time', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { roundDurationSeconds: 1, gracePeriodSeconds: 2 })
    const ws = listen(s, sessionId)
    await ws.ready
    const round = await reachAudienceRound(s, sessionId)
    const opened = Date.now()

    await vi.waitFor(() => expect(ws.events.some((e) => e.type === 'round.extended')).toBe(true), { timeout: 3000 })
    const extended = ws.events.find((e) => e.type === 'round.extended')
    expect(extended?.type === 'round.extended' && extended.roundId).toBe(round.id)
    expect(extended?.type === 'round.extended' && new Date(extended.closesAt).getTime() - opened).toBeGreaterThan(2500)
    expect(lichess.botMoves).toEqual([]) // waiting

    say('c5', 'UClatecomer') // inside the grace period
    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:c7c5']), { timeout: 5000 }) // theirs, not the bot's own e5
    expect(ws.events.filter((e) => e.type === 'round.extended')).toHaveLength(1)
    const candidates = await prisma(s).moveCandidate.findMany({ where: { roundId: round.id } })
    expect(candidates.map((c) => c.viewerId)).toEqual(['UClatecomer'])
  })

  it('SKIP (default): after the grace period CrowdChess plays its own legal move', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { roundDurationSeconds: 1, gracePeriodSeconds: 1, noProposalBehavior: 'SKIP' })
    const ws = listen(s, sessionId)
    await ws.ready
    const round = await reachAudienceRound(s, sessionId)
    const started = Date.now()

    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:e7e5']), { timeout: 6000 })
    expect(Date.now() - started).toBeGreaterThan(1700) // voting window plus the grace period
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    expect(ws.events.filter((e) => e.type === 'round.extended')).toHaveLength(1)
    const candidates = await prisma(s).moveCandidate.findMany({ where: { roundId: round.id } })
    expect(candidates.map((c) => c.viewerId)).toEqual(['bot:fallback'])
  })

  it('ABORT: after the grace period the session ends and no move is played', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { roundDurationSeconds: 1, gracePeriodSeconds: 1, noProposalBehavior: 'ABORT' })
    await reachAudienceRound(s, sessionId)

    await waitForStatus(s, sessionId, 'ABORTED', 6000)
    const transition = await prisma(s).sessionTransition.findFirstOrThrow({ where: { sessionId, event: 'ABORT' } })
    expect(transition.reason).toMatch(/noProposalBehavior is ABORT/)
    expect(lichess.botMoves).toEqual([])
    await vi.waitFor(() => expect(lichess.games.get('game1')?.status).toBe('aborted'))
  })

  it('does not use the grace period when the chat is not attached (nobody could have answered)', async () => {
    const s = await signIn(await startApp())
    const res = await request(s.app.url).post('/api/sessions').set(s.auth).send({ mode: 'DEMOCRACY', settings: { streamerLichessUsername: 'streamer', gracePeriodSeconds: 30, roundDurationSeconds: 30 } }).expect(201)
    const sessionId = res.body.session.id as string
    await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
    lichess.sendChallenge('game1')
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    const started = Date.now()
    lichess.playStreamerMove('game1', 'e2e4')
    await vi.waitFor(() => expect(lichess.botMoves).toHaveLength(1), { timeout: 3000 })
    expect(Date.now() - started).toBeLessThan(1500)
  })
})
