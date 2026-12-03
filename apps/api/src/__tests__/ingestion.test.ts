import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import WebSocket from 'ws'
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { WSEventSchema, type WSEvent } from '@crowdchess/contracts'
import { AuditService } from '../security/audit.service.js'
import { ChatIngestionService } from '../ingestion/chat-ingestion.service.js'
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

async function startApp(ingestion: object = {}) {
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
        maxRestarts: 3,
        restartBackoffMs: 20,
        publishIntervalMs: 30,
        dedupPrefix: `test:dedup:${randomUUID()}:`,
        ...ingestion,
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

async function signIn(app: TestApp, connectYoutube = true): Promise<Streamer> {
  const res = await request(app.url).post('/api/auth/dev-login').send({ displayName: 'Streamer', lichessUsername: 'streamer' }).expect(200)
  const auth = { Authorization: `Bearer ${res.body.token}` }
  if (connectYoutube) {
    const { body } = await request(app.url).post('/api/youtube/connect').set(auth).expect(200)
    await request(app.url).get(`/api/youtube/callback?code=${youtube.issueCode()}&state=${body.state}`).set(auth).expect(200)
  }
  return { app, token: res.body.token, auth }
}

async function createSession(s: Streamer, overrides: { youtubeBroadcastId?: string | null; settings?: object } = {}) {
  await s.app.app.get(PrismaService).session.deleteMany({ where: { status: 'WAITING_FOR_LICHESS_CHALLENGE' } })
  const body = {
    mode: 'DEMOCRACY',
    ...(overrides.youtubeBroadcastId === null ? {} : { youtubeBroadcastId: overrides.youtubeBroadcastId ?? 'live1' }),
    settings: { streamerLichessUsername: 'streamer', roundDurationSeconds: 1, gracePeriodSeconds: 1, ...overrides.settings },
  }
  const res = await request(s.app.url).post('/api/sessions').set(s.auth).send(body).expect(201)
  return res.body.session.id as string
}

const statusOf = async (s: Streamer, id: string) => (await request(s.app.url).get(`/api/sessions/${id}`).set(s.auth)).body.session?.status as string
const waitForStatus = (s: Streamer, id: string, status: string, timeout = 4000) =>
  vi.waitFor(async () => expect(await statusOf(s, id)).toBe(status), { timeout, interval: 25 })
const chatPolls = () => youtube.requests.filter((r) => r.includes('liveChat/messages')).length
const prisma = (s: Streamer) => s.app.app.get(PrismaService)

/** Start the session and play until the audience has to answer 1.e4. Returns the open round. */
async function reachAudienceRound(s: Streamer, sessionId: string) {
  await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
  await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
  await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
  lichess.sendChallenge('game1')
  await waitForStatus(s, sessionId, 'STREAMER_TURN')
  lichess.playStreamerMove('game1', 'e2e4')
  await waitForStatus(s, sessionId, 'AUDIENCE_TURN')
  const game = await prisma(s).game.findFirstOrThrow({ where: { sessionId } })
  return vi.waitFor(async () => prisma(s).round.findFirstOrThrow({ where: { gameId: game.id, status: 'OPEN' } }), { timeout: 3000 })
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

const say = (text: string, viewer: string, id?: string) => youtube.addMessage(CHAT, { text, authorChannelId: viewer, authorDisplayName: viewer, id })

describe('a full audience round', () => {
  it('collects chat submissions while the round is open, then plays the first candidate', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    const ws = listen(s, sessionId)
    await ws.ready
    const round = await reachAudienceRound(s, sessionId)

    // The audience speaks: two for e5, one for Nf6, plus chatter, an illegal move and a duplicate delivery.
    say('e5', 'UCalice')
    say('!move e5', 'UCbob')
    say('Nf6', 'UCcarol')
    say('great stream!', 'UCdan')
    say('e2e4', 'UCerin') // not legal for Black
    const dupId = `dup-${randomUUID()}`
    youtube.addMessage(CHAT, { id: dupId, text: 'c5', authorChannelId: 'UCfrank' })
    youtube.addMessage(CHAT, { id: dupId, text: 'c5', authorChannelId: 'UCfrank' })

    await vi.waitFor(async () => {
      const update = [...ws.events].reverse().find((e) => e.type === 'round.updated')
      expect(update).toBeDefined()
      expect(update!.type === 'round.updated' && update!.candidates.map((c) => [c.san, c.submissionCount])).toEqual([['e5', 2], ['Nf6', 1], ['c5', 1]])
    }, { timeout: 3000 })

    // The bot waits for the voting window; it has not moved yet.
    expect(lichess.botMoves).toEqual([])
    expect((await prisma(s).round.findUniqueOrThrow({ where: { id: round.id } })).status).toBe('OPEN')

    // At the deadline the round closes, the first candidate (e5) is chosen and played.
    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:e7e5']), { timeout: 4000 })
    await waitForStatus(s, sessionId, 'STREAMER_TURN')

    const stored = await prisma(s).round.findUniqueOrThrow({ where: { id: round.id }, include: { moveCandidates: true } })
    expect(stored).toMatchObject({ status: 'CONFIRMED', selectedMove: 'e7e5' })
    expect(stored.moveCandidates.map((c) => [c.viewerId, c.canonicalUci]).sort()).toEqual([
      ['UCalice', 'e7e5'], ['UCbob', 'e7e5'], ['UCcarol', 'g8f6'], ['UCfrank', 'c7c5'],
    ])
    // Only real submissions were recorded: no chatter, no illegal move, one copy of the duplicated message.
    expect(await prisma(s).chatEvent.count({ where: { roundId: round.id } })).toBe(4)

    // The dashboard saw the round open, change, close and settle.
    await vi.waitFor(() => expect(ws.events.some((e) => e.type === 'move.confirmed')).toBe(true))
    const kinds = ws.events.flatMap((e) => (e.type.startsWith('round.') ? [e.type === 'round.closed' ? `closed:${e.status}` : e.type] : []))
    expect(kinds[0]).toBe('round.opened')
    expect(kinds).toContain('round.updated')
    expect(kinds.slice(-3)).toEqual(['closed:CLOSED', 'closed:SUBMITTING', 'closed:CONFIRMED'])
    const opened = ws.events.find((e) => e.type === 'round.opened')
    expect(opened?.type === 'round.opened' && new Date(opened.closesAt).getTime() - new Date(round.opensAt).getTime()).toBeGreaterThanOrEqual(900)
  })

  it('falls back to the bot’s own move when nobody answers', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    const round = await reachAudienceRound(s, sessionId)
    say('lol', 'UCdan') // chatter only

    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:e7e5']), { timeout: 4000 })
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    const candidates = await prisma(s).moveCandidate.findMany({ where: { roundId: round.id } })
    expect(candidates.map((c) => c.viewerId)).toEqual(['bot:fallback'])
  })

  it('refuses submissions outside a round: while the streamer thinks and after the round closed', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
    lichess.sendChallenge('game1')
    await waitForStatus(s, sessionId, 'STREAMER_TURN')

    say('e5', 'UCearly') // the streamer is still to move: no round
    const polls = chatPolls()
    await vi.waitFor(() => expect(chatPolls()).toBeGreaterThan(polls + 2)) // it has certainly been read
    expect(await prisma(s).chatEvent.count({ where: { viewerPlatformId: 'UCearly' } })).toBe(0)

    lichess.playStreamerMove('game1', 'e2e4')
    await vi.waitFor(() => expect(lichess.botMoves).toHaveLength(1), { timeout: 4000 }) // fallback move
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    say('Nf6', 'UClate') // after the round
    const after = chatPolls()
    await vi.waitFor(() => expect(chatPolls()).toBeGreaterThan(after + 2))
    expect(await prisma(s).chatEvent.count({ where: { viewerPlatformId: 'UClate' } })).toBe(0)
    expect(await prisma(s).moveCandidate.count({ where: { viewerId: { in: ['UCearly', 'UClate'] } } })).toBe(0)
  })

  it('coalesces a burst of submissions into few round.updated events, ending complete', async () => {
    const s = await signIn(await startApp({ publishIntervalMs: 100 }))
    const sessionId = await createSession(s, { settings: { roundDurationSeconds: 2, maxCandidatesPerRound: 50 } })
    const ws = listen(s, sessionId)
    await ws.ready
    await reachAudienceRound(s, sessionId)

    for (let i = 0; i < 15; i++) say(i % 2 ? 'e5' : 'c5', `UCviewer${i}`)
    await vi.waitFor(() => {
      const last = [...ws.events].reverse().find((e) => e.type === 'round.updated')
      expect(last?.type === 'round.updated' && last.candidates.reduce((n, c) => n + c.submissionCount, 0)).toBe(15)
    }, { timeout: 3000 })
    const updates = ws.events.filter((e) => e.type === 'round.updated')
    expect(updates.length).toBeLessThan(10)
  })
})

describe('untrusted chat', () => {
  it('stops a viewer who floods, across the whole chat, and records it', async () => {
    const s = await signIn(await startApp({ viewerLimit: { limit: 3, windowMs: 60_000 }, rateLimitPrefix: `test:rl:chat:${randomUUID()}:` }))
    const sessionId = await createSession(s, { settings: { roundDurationSeconds: 5 } })
    const round = await reachAudienceRound(s, sessionId)
    const spy = vi.spyOn(s.app.app.get(AuditService), 'record')

    // Distinct messages, so only the flood limit can be what stops the fourth.
    for (const [i, move] of ['e5', 'Nf6', 'c5', 'd5', 'g6'].entries()) say(move, 'UCspammer', `spam-${i}`)
    await vi.waitFor(() => expect(spy).toHaveBeenCalledWith('chat.rate_limited', expect.objectContaining({ source: 'viewer:UCspammer' })), { timeout: 3000 })

    // The third message got through; the fourth did not replace it.
    const live = await prisma(s).moveCandidate.findFirstOrThrow({ where: { roundId: round.id, viewerId: 'UCspammer', valid: true } })
    expect(live.canonicalUci).toBe('c7c5')
    expect(spy.mock.calls.filter(([e]) => e === 'chat.rate_limited')).toHaveLength(1) // reported once, not per message

    // Other viewers are unaffected.
    say('e5', 'UCalice')
    await vi.waitFor(async () => expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id, viewerId: 'UCalice' } })).toBe(1), { timeout: 3000 })
  })

  it('a flood over the chat’s limit costs no database lookups', async () => {
    const s = await signIn(await startApp({ sessionLimit: { limit: 3, windowMs: 60_000 }, rateLimitPrefix: `test:rl:chat:${randomUUID()}:` }))
    const sessionId = await createSession(s, { settings: { roundDurationSeconds: 5 } })
    const round = await reachAudienceRound(s, sessionId)
    const audit = vi.spyOn(s.app.app.get(AuditService), 'record')
    // The ingestion's own lookup of the open round (the game loop's queries look different).
    const delegate = prisma(s).round
    const findFirst = delegate.findFirst.bind(delegate) as (args: unknown) => unknown
    // Prisma's delegate methods need their own `this`, so the spy calls through to a bound copy.
    const lookups = vi.spyOn(delegate, 'findFirst').mockImplementation(((args: unknown) => findFirst(args)) as never)
    const roundLookups = () => lookups.mock.calls.filter(([args]) => (args as { where?: { status?: unknown } })?.where?.status === 'OPEN').length
    const moves = ['e5', 'Nf6', 'c5', 'd5', 'g6', 'e6', 'c6', 'd6', 'Nc6', 'a6']
    for (let i = 0; i < 40; i++) say(moves[i % moves.length], `UCflood${i}`, `flood-${i}`)
    await vi.waitFor(() => expect(audit).toHaveBeenCalledWith('chat.rate_limited', expect.objectContaining({ source: 'session' })), { timeout: 3000 })
    await vi.waitFor(async () => expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id } })).toBe(3), { timeout: 3000 })
    await new Promise((r) => setTimeout(r, 200)) // let the rest of the flood be read
    // Three messages got past the limit; the open round was looked up once and then remembered.
    expect(roundLookups()).toBeLessThanOrEqual(1)
  })

  it('stores a viewer’s display name without control, invisible or direction-override characters', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { settings: { roundDurationSeconds: 5 } })
    const round = await reachAudienceRound(s, sessionId)
    youtube.addMessage(CHAT, { text: 'e5', authorChannelId: 'UCmallory', authorDisplayName: 'Mal\u202Elory\u0000 \u200B  Evil', id: 'm1' })
    await vi.waitFor(async () => expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id, viewerId: 'UCmallory' } })).toBe(1), { timeout: 3000 })
    const event = await prisma(s).chatEvent.findFirstOrThrow({ where: { viewerPlatformId: 'UCmallory' } })
    expect(event.viewerDisplayName).toBe('Mallory Evil')
  })
})

describe('ingestion lifecycle', () => {
  it('stops reading chat when the session is paused, and reads it again after resume', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
    lichess.sendChallenge('game1')
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    const ingestion = s.app.app.get(ChatIngestionService)
    expect(ingestion.isActive(sessionId)).toBe(true)

    await request(s.app.url).post(`/api/sessions/${sessionId}/pause`).set(s.auth).expect(200)
    expect(ingestion.isActive(sessionId)).toBe(false)
    await new Promise((r) => setTimeout(r, 100)) // let any poll already under way finish
    const frozen = chatPolls()
    await new Promise((r) => setTimeout(r, 300))
    expect(chatPolls()).toBe(frozen)

    await request(s.app.url).post(`/api/sessions/${sessionId}/resume`).set(s.auth).expect(200)
    expect(ingestion.isActive(sessionId)).toBe(true)
    await vi.waitFor(() => expect(chatPolls()).toBeGreaterThan(frozen + 2))
  })

  it('stops reading chat when the session is stopped, and when the game ends', async () => {
    const s = await signIn(await startApp())
    const stopped = await createSession(s)
    await request(s.app.url).post(`/api/sessions/${stopped}/start`).set(s.auth).expect(200)
    await waitForStatus(s, stopped, 'WAITING_FOR_LICHESS_CHALLENGE')
    const ingestion = s.app.app.get(ChatIngestionService)
    expect(ingestion.isActive(stopped)).toBe(true)
    await request(s.app.url).post(`/api/sessions/${stopped}/stop`).set(s.auth).expect(200)
    expect(ingestion.isActive(stopped)).toBe(false)

    const finished = await createSession(s)
    await request(s.app.url).post(`/api/sessions/${finished}/start`).set(s.auth).expect(200)
    await waitForStatus(s, finished, 'WAITING_FOR_LICHESS_CHALLENGE')
    await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
    lichess.sendChallenge('game2')
    await waitForStatus(s, finished, 'STREAMER_TURN')
    lichess.finishGame('game2', 'resign', 'black')
    await waitForStatus(s, finished, 'COMPLETED')
    expect(ingestion.isActive(finished)).toBe(false)
  })

  it('stops the session when the broadcast ends, since there is no audience left to play', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s)
    await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
    lichess.sendChallenge('game1')
    await waitForStatus(s, sessionId, 'STREAMER_TURN')

    youtube.endChat(CHAT)
    await waitForStatus(s, sessionId, 'ABORTED')
    expect(s.app.app.get(ChatIngestionService).isActive(sessionId)).toBe(false)
    await vi.waitFor(() => expect(lichess.botMoves).toEqual([]), { timeout: 500 })
  })

  it('recovers when YouTube drops the connection: reopens the stream and keeps accepting submissions', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { settings: { roundDurationSeconds: 3 } })
    const round = await reachAudienceRound(s, sessionId)

    // Enough failures to make the stream give up twice (2 retries each), forcing reconnects.
    youtube.failNext(6, 503, { path: /liveChat/ })
    await vi.waitFor(() => expect(youtube.requests.filter((r) => r.includes('liveChat')).length).toBeGreaterThan(6))
    say('e5', 'UCalice')

    await vi.waitFor(async () => {
      expect(await prisma(s).moveCandidate.count({ where: { roundId: round.id, viewerId: 'UCalice' } })).toBe(1)
    }, { timeout: 3000 })
    expect(s.app.app.get(ChatIngestionService).isActive(sessionId)).toBe(true)
  })

  it('pauses (rather than letting the bot play alone) when the chat keeps failing', async () => {
    const s = await signIn(await startApp({ maxRestarts: 1 }))
    const sessionId = await createSession(s)
    await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    youtube.failNext(100, 503, { path: /liveChat/ })
    await vi.waitFor(() => expect(s.app.app.get(ChatIngestionService).isActive(sessionId)).toBe(false), { timeout: 3000 })
    await waitForStatus(s, sessionId, 'PAUSED')
    const transition = await prisma(s).sessionTransition.findFirstOrThrow({ where: { sessionId, event: 'PAUSE' } })
    expect(transition.reason).toMatch(/lost the YouTube chat/)

    // Resuming while YouTube cannot be reached is refused, with the reason.
    youtube.clearFailures()
    youtube.failNext(20, 503, { path: /liveBroadcasts/ })
    const refused = await request(s.app.url).post(`/api/sessions/${sessionId}/resume`).set(s.auth)
    expect(refused.status).toBe(409)
    expect(await statusOf(s, sessionId)).toBe('PAUSED')

    // Once YouTube works again, resume reattaches the chat and carries on.
    youtube.clearFailures()
    await request(s.app.url).post(`/api/sessions/${sessionId}/resume`).set(s.auth).expect(200)
    expect(await statusOf(s, sessionId)).toBe('WAITING_FOR_LICHESS_CHALLENGE')
    expect(s.app.app.get(ChatIngestionService).isActive(sessionId)).toBe(true)
  })
})

describe('restart recovery', () => {
  /** Simulates the process dying: our records stay as they were, the chat is no longer followed. */
  async function crash(app: TestApp) {
    await app.close()
    apps = apps.filter((a) => a !== app)
  }

  it('follows the chat again after a restart mid-game, so the audience still decides the move', async () => {
    const first = await startApp()
    const s = await signIn(first)
    const sessionId = await createSession(s, { settings: { roundDurationSeconds: 2 } })
    await request(first.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
    lichess.sendChallenge('game1')
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    await crash(first)

    const second = await startApp()
    const t = { ...s, app: second }
    await vi.waitFor(() => expect(second.app.get(ChatIngestionService).isActive(sessionId)).toBe(true), { timeout: 3000 })
    lichess.playStreamerMove('game1', 'e2e4')
    await waitForStatus(t, sessionId, 'AUDIENCE_TURN')
    const game = await prisma(t).game.findFirstOrThrow({ where: { sessionId } })
    const round = await vi.waitFor(() => prisma(t).round.findFirstOrThrow({ where: { gameId: game.id, status: 'OPEN' } }), { timeout: 3000 })
    // A real voting window, not the one-second stand-in used when nobody is watching.
    expect(round.closesAt!.getTime() - round.opensAt.getTime()).toBeGreaterThanOrEqual(1900)
    say('Nf6', 'UCalice')
    // The audience's move is played, not the bot's own fallback (e5).
    await vi.waitFor(() => expect(lichess.botMoves).toEqual(['game1:g8f6']), { timeout: 5000 })
  })

  it('pauses with the reason when the chat cannot be reattached after a restart', async () => {
    const first = await startApp()
    const s = await signIn(first)
    const sessionId = await createSession(s)
    await request(first.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    await vi.waitFor(() => expect(lichess.connections.get('/api/stream/event')).toBeGreaterThan(0))
    lichess.sendChallenge('game1')
    await waitForStatus(s, sessionId, 'STREAMER_TURN')
    await crash(first)

    youtube.failNext(100, 503, { path: /liveBroadcasts/ })
    const second = await startApp()
    const t = { ...s, app: second }
    await waitForStatus(t, sessionId, 'PAUSED')
    const pause = await prisma(t).sessionTransition.findFirstOrThrow({ where: { sessionId, event: 'PAUSE' } })
    expect(pause.reason).toMatch(/could not reattach the YouTube chat after a restart/)
    // The bot does not play alone while paused.
    lichess.playStreamerMove('game1', 'e2e4')
    await new Promise((r) => setTimeout(r, 300))
    expect(lichess.botMoves).toEqual([])
  })

  it('follows the chat again for a session still waiting for the challenge', async () => {
    const first = await startApp()
    const s = await signIn(first)
    const sessionId = await createSession(s)
    await request(first.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    await crash(first)

    const second = await startApp()
    await vi.waitFor(() => expect(second.app.get(ChatIngestionService).isActive(sessionId)).toBe(true), { timeout: 3000 })
  })

  it('finishes connecting to YouTube for a session the old process left half way', async () => {
    const first = await startApp()
    const s = await signIn(first)
    const sessionId = await createSession(s)
    await crash(first)
    // The old process had started the session but died before attaching the chat.
    const db = new PrismaService(testConfig())
    await db.$connect()
    await db.session.update({ where: { id: sessionId }, data: { status: 'CONNECTING_YOUTUBE', startedAt: new Date() } })
    await db.$disconnect()

    const second = await startApp()
    const t = { ...s, app: second }
    await waitForStatus(t, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    expect(second.app.get(ChatIngestionService).isActive(sessionId)).toBe(true)
  })
})

describe('starting a session with YouTube', () => {
  it('fails the session with a clear reason when no YouTube channel is connected', async () => {
    const s = await signIn(await startApp(), false)
    const sessionId = await createSession(s)
    await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'FAILED')
    const last = await prisma(s).sessionTransition.findFirstOrThrow({ where: { sessionId, event: 'FAIL' } })
    expect(last.reason).toMatch(/no active YouTube connection/)
  })

  it('fails the session when the selected broadcast does not exist', async () => {
    const s = await signIn(await startApp())
    const sessionId = await createSession(s, { youtubeBroadcastId: 'does-not-exist' })
    await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'FAILED')
    expect((await prisma(s).sessionTransition.findFirstOrThrow({ where: { sessionId, event: 'FAIL' } })).reason).toMatch(/not found or has no live chat/)
  })

  it('does not need YouTube at all when no broadcast is selected', async () => {
    const s = await signIn(await startApp(), false)
    const sessionId = await createSession(s, { youtubeBroadcastId: null })
    await request(s.app.url).post(`/api/sessions/${sessionId}/start`).set(s.auth).expect(200)
    await waitForStatus(s, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    expect(s.app.app.get(ChatIngestionService).isActive(sessionId)).toBe(false)
  })
})
