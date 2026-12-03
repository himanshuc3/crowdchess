import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import request from 'supertest'
import WebSocket from 'ws'
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { replayMoves, whoseTurn } from '@crowdchess/chess'
import { GameStateEventSchema, MoveConfirmedEventSchema, WSEventSchema, type WSEvent } from '@crowdchess/contracts'
import { OrchestratorService } from '../orchestrator/orchestrator.service.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { startTestApp, testConfig, type TestApp } from './test-app.js'

let mock: MockLichess
let apps: TestApp[] = []
let sockets: WebSocket[] = []

beforeEach(async () => {
  mock = await MockLichess.start()
})
afterEach(async () => {
  for (const ws of sockets) ws.close()
  sockets = []
  for (const app of apps) await app.close()
  apps = []
  await mock.close()
})

/** Starts the full app wired to the mock Lichess, with fast retries. */
async function startApp(options: { eventChannel?: string; retryDelayMs?: number; maxSendAttempts?: number } = {}) {
  const app = await startTestApp({
    config: testConfig({ LICHESS_BOT_TOKEN: mock.token, LICHESS_BASE_URL: mock.url }),
    eventChannel: options.eventChannel,
    orchestrator: {
      retryDelayMs: options.retryDelayMs ?? 50,
      maxSendAttempts: options.maxSendAttempts,
      clientOptions: { maxRetries: 0 },
      adapterOptions: { backoff: { baseMs: 5, maxMs: 20, jitter: 0 } },
    },
  })
  apps.push(app)
  return app
}

async function signIn(app: TestApp) {
  const res = await request(app.url).post('/api/auth/dev-login').send({ displayName: 'Streamer', lichessUsername: 'streamer' }).expect(200)
  return res.body.token as string
}

async function createSession(app: TestApp, token: string, settings: object = { streamerLichessUsername: 'streamer' }) {
  // Sessions left by other tests would otherwise compete for the challenge.
  await app.app.get(PrismaService).session.deleteMany({ where: { status: 'WAITING_FOR_LICHESS_CHALLENGE' } })
  const res = await request(app.url).post('/api/sessions').set('Authorization', `Bearer ${token}`).send({ mode: 'DEMOCRACY', settings }).expect(201)
  return res.body.session.id as string
}

const statusOf = async (app: TestApp, token: string, id: string) =>
  (await request(app.url).get(`/api/sessions/${id}`).set('Authorization', `Bearer ${token}`)).body.session?.status as string

async function waitForStatus(app: TestApp, token: string, id: string, status: string) {
  await vi.waitFor(async () => expect(await statusOf(app, token, id)).toBe(status), { timeout: 4000, interval: 25 })
}

/** Start the session, have the streamer challenge, and wait until it is the streamer's turn. */
async function startGame(app: TestApp, token: string, sessionId: string, gameId = 'game1') {
  await request(app.url).post(`/api/sessions/${sessionId}/start`).set('Authorization', `Bearer ${token}`).expect(200)
  await waitForStatus(app, token, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
  await vi.waitFor(() => expect(mock.connections.get('/api/stream/event')).toBeGreaterThan(0))
  mock.sendChallenge(gameId)
}

function listen(app: TestApp, token: string, sessionId: string) {
  const events: WSEvent[] = []
  const ws = new WebSocket(app.wsUrl, { headers: { Cookie: `cc_session=${token}` } })
  sockets.push(ws)
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString())
    if (msg.type) events.push(WSEventSchema.parse(msg))
  })
  const ready = new Promise<void>((resolve) =>
    ws.on('open', () => {
      ws.send(JSON.stringify({ event: 'subscribe', data: { sessionId } }))
      setTimeout(resolve, 100)
    }),
  )
  return { events, ready }
}

const dbGame = (app: TestApp, sessionId: string) => app.app.get(PrismaService).game.findFirstOrThrow({ where: { sessionId } })

describe('streamer vs bot', () => {
  it('plays a streamer move, answers with the bot move, and keeps going', async () => {
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    const ws = listen(app, token, sessionId)
    await ws.ready

    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
    expect(mock.accepted).toEqual(['game1'])

    mock.playStreamerMove('game1', 'e2e4')
    await vi.waitFor(() => expect(mock.botMoves).toEqual(['game1:e7e5']), { timeout: 4000 })
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    mock.playStreamerMove('game1', 'g1f3')
    await vi.waitFor(() => expect(mock.botMoves).toHaveLength(2), { timeout: 4000 })
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    // Every bot move is legal in the position it was played in.
    const played = mock.games.get('game1')!.moves
    expect(played).toHaveLength(4)
    expect(() => replayMoves(null, played)).not.toThrow()

    // The records agree with Lichess.
    const prisma = app.app.get(PrismaService)
    const game = await dbGame(app, sessionId)
    expect(game).toMatchObject({ botColor: 'black', platformGameId: 'game1', status: 'ACTIVE' })
    expect(game.currentFen).toBe(replayMoves(null, played).fen)
    const rounds = await prisma.round.findMany({ where: { gameId: game.id }, orderBy: { ply: 'asc' } })
    expect(rounds.map((r) => [r.ply, r.status, r.selectedMove])).toEqual([
      [1, 'CONFIRMED', 'e7e5'],
      [3, 'CONFIRMED', played[3]],
    ])
    const commands = await prisma.moveCommand.findMany({ where: { gameId: game.id } })
    expect(commands.map((c) => c.status)).toEqual(['CONFIRMED', 'CONFIRMED'])
    expect(commands.every((c) => c.attempts === 1)).toBe(true)

    // The dashboard saw the whole story, in order.
    await vi.waitFor(() => expect(ws.events.filter((e) => e.type === 'move.confirmed')).toHaveLength(2))
    const sessionStatuses = ws.events.flatMap((e) => (e.type === 'session.updated' ? [e.status] : []))
    expect(sessionStatuses.slice(0, 9)).toEqual([
      'CONNECTING_YOUTUBE',
      'WAITING_FOR_LICHESS_CHALLENGE',
      'GAME_READY',
      'STREAMER_TURN',
      'AUDIENCE_TURN',
      'MOVE_SUBMITTING',
      'STREAMER_TURN',
      'AUDIENCE_TURN',
      'MOVE_SUBMITTING',
    ])
    const confirmed = ws.events.filter((e) => e.type === 'move.confirmed').map((e) => MoveConfirmedEventSchema.parse(e))
    expect(confirmed[0]).toMatchObject({ sessionId, moveUci: 'e7e5', moveSan: 'e5' })
    const states = ws.events.filter((e) => e.type === 'game.state').map((e) => GameStateEventSchema.parse(e))
    expect(states.at(-1)?.moveList).toEqual(replayMoves(null, played).san)
    expect(ws.events.filter((e) => e.type === 'round.opened')).toHaveLength(2)
  })

  it('moves first when the bot has White', async () => {
    mock.botColorOnAccept = 'white'
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token)

    await startGame(app, token, sessionId)
    await vi.waitFor(() => expect(mock.botMoves).toEqual(['game1:e2e4']), { timeout: 4000 })
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
    expect(await dbGame(app, sessionId)).toMatchObject({ botColor: 'white' })
  })

  it('ends the session when Lichess ends the game', async () => {
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    const ws = listen(app, token, sessionId)
    await ws.ready
    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
    mock.playStreamerMove('game1', 'f2f3')
    await vi.waitFor(() => expect(mock.botMoves).toHaveLength(1), { timeout: 4000 })
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    mock.finishGame('game1', 'resign', 'black') // the streamer resigns

    await waitForStatus(app, token, sessionId, 'COMPLETED')
    const prisma = app.app.get(PrismaService)
    const game = await dbGame(app, sessionId)
    expect(game.status).toBe('COMPLETED')
    expect((await prisma.session.findUniqueOrThrow({ where: { id: sessionId } })).endedAt).not.toBeNull()
    await vi.waitFor(() => expect(ws.events.some((e) => e.type === 'game.state' && e.isGameOver)).toBe(true))
    // The follower let go of the finished game.
    await vi.waitFor(() => expect(app.app.get(OrchestratorService).isFollowingGame(sessionId)).toBe(false))
  })

  it('declines challenges it cannot use', async () => {
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token, { streamerLichessUsername: 'streamer' })
    await request(app.url).post(`/api/sessions/${sessionId}/start`).set('Authorization', `Bearer ${token}`).expect(200)
    await waitForStatus(app, token, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    await vi.waitFor(() => expect(mock.connections.get('/api/stream/event')).toBeGreaterThan(0))

    mock.sendChallenge('stranger', { id: 'someone-else', name: 'Someone Else' })
    mock.sendChallenge('variant', { id: 'streamer', name: 'Streamer' }, 'chess960')
    await vi.waitFor(() => expect(mock.declined.sort()).toEqual(['stranger', 'variant']))
    expect(mock.accepted).toEqual([])
    expect(await statusOf(app, token, sessionId)).toBe('WAITING_FOR_LICHESS_CHALLENGE')

    mock.sendChallenge('real') // the right player, standard chess
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
    expect(mock.accepted).toEqual(['real'])
  })

  it('accepts only the verified account, whatever username the request claimed', async () => {
    const app = await startApp()
    const token = await signIn(app) // verified as "streamer"
    const sessionId = await createSession(app, token, { streamerLichessUsername: 'impostor' })
    const stored = await app.app.get(PrismaService).session.findUniqueOrThrow({ where: { id: sessionId } })
    expect((stored.settingsJson as { streamerLichessUsername?: string }).streamerLichessUsername).toBe('streamer')
    await request(app.url).post(`/api/sessions/${sessionId}/start`).set('Authorization', `Bearer ${token}`).expect(200)
    await waitForStatus(app, token, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    await vi.waitFor(() => expect(mock.connections.get('/api/stream/event')).toBeGreaterThan(0))
    mock.sendChallenge('claimed', { id: 'impostor', name: 'Impostor' })
    await vi.waitFor(() => expect(mock.declined).toEqual(['claimed']))
    mock.sendChallenge('verified')
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
    expect(mock.accepted).toEqual(['verified'])
  })

  it('no longer gives a session with no username to whoever challenges first', async () => {
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await request(app.url).post(`/api/sessions/${sessionId}/start`).set('Authorization', `Bearer ${token}`).expect(200)
    await waitForStatus(app, token, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
    // A session from before verification existed, with no username recorded.
    await app.app.get(PrismaService).session.update({ where: { id: sessionId }, data: { settingsJson: { roundDurationSeconds: 20 } } })
    await vi.waitFor(() => expect(mock.connections.get('/api/stream/event')).toBeGreaterThan(0))
    mock.sendChallenge('anyone', { id: 'random_player', name: 'Random Player' })
    await vi.waitFor(() => expect(mock.declined).toEqual(['anyone']))
    expect(mock.accepted).toEqual([])
    expect(await statusOf(app, token, sessionId)).toBe('WAITING_FOR_LICHESS_CHALLENGE')
  })
})

describe('sending the move', () => {
  it('retries a transient failure and still plays exactly one move', async () => {
    const app = await startApp({ retryDelayMs: 40 })
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    mock.failNext(2, 503, { path: /\/move\// })
    mock.playStreamerMove('game1', 'e2e4')

    await vi.waitFor(() => expect(mock.botMoves).toEqual(['game1:e7e5']), { timeout: 4000 })
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
    const commands = await app.app.get(PrismaService).moveCommand.findMany({ where: { gameId: (await dbGame(app, sessionId)).id } })
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({ status: 'CONFIRMED', uci: 'e7e5' })
    // Two failed sends were counted before the one that worked.
    expect(commands[0].attempts).toBe(3)
  })

  it('waits longer after each failed send, pauses when Lichess stays unreachable, and sends the move on resume', async () => {
    const app = await startApp({ retryDelayMs: 40, maxSendAttempts: 4 })
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
    mock.failNext(1000, 503, { path: /\/move\// })
    mock.playStreamerMove('game1', 'e2e4')

    // Note when each failed send is recorded.
    const prisma = app.app.get(PrismaService)
    const seenAt: number[] = []
    await vi.waitFor(async () => {
      const command = await prisma.moveCommand.findFirst({ where: { gameId: (await dbGame(app, sessionId)).id } })
      while (command && seenAt.length < command.attempts) seenAt.push(Date.now())
      expect(seenAt.length).toBe(4)
    }, { timeout: 5000, interval: 5 })
    const gaps = seenAt.slice(1).map((t, i) => t - seenAt[i])
    // 40 ms, 80 ms, 160 ms: each wait about twice the one before.
    expect(gaps[0]).toBeGreaterThanOrEqual(30)
    expect(gaps[1]).toBeGreaterThan(gaps[0] * 1.4)
    expect(gaps[2]).toBeGreaterThan(gaps[1] * 1.4)

    await waitForStatus(app, token, sessionId, 'PAUSED')
    const pause = await prisma.sessionTransition.findFirstOrThrow({ where: { sessionId, event: 'PAUSE' }, orderBy: { id: 'desc' } })
    expect(pause.reason).toMatch(/Lichess is unreachable: sending e7e5 failed 4 times in a row.*sent on resume/)
    // Nothing more is tried while paused, and the move is still waiting to be sent.
    await new Promise((r) => setTimeout(r, 400))
    const waiting = await prisma.moveCommand.findFirstOrThrow({ where: { gameId: (await dbGame(app, sessionId)).id } })
    expect(waiting).toMatchObject({ status: 'PENDING', attempts: 4 })
    expect(mock.botMoves).toEqual([])

    // Lichess is back; the streamer resumes and the same move is played, once.
    mock.clearFailures()
    await request(app.url).post(`/api/sessions/${sessionId}/resume`).set('Authorization', `Bearer ${token}`).expect(200)
    await vi.waitFor(() => expect(mock.botMoves).toEqual(['game1:e7e5']), { timeout: 4000 })
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
    const commands = await prisma.moveCommand.findMany({ where: { gameId: (await dbGame(app, sessionId)).id } })
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({ status: 'CONFIRMED', uci: 'e7e5' })
  })

  it('records a refusal from Lichess, does not resend it, and asks again for the same ply', async () => {
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    mock.failNext(1, 400, { path: /\/move\// })
    mock.playStreamerMove('game1', 'e2e4')

    const prisma = app.app.get(PrismaService)
    const game = await dbGame(app, sessionId)
    // The refused attempt is on record; a second round for the same ply then plays a move.
    await vi.waitFor(async () => expect(mock.botMoves).toHaveLength(1), { timeout: 4000 })
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    const rounds = await prisma.round.findMany({ where: { gameId: game.id }, orderBy: { attempt: 'asc' } })
    expect(rounds.map((r) => [r.ply, r.attempt, r.status])).toEqual([[1, 1, 'SKIPPED'], [1, 2, 'CONFIRMED']])
    const commands = await prisma.moveCommand.findMany({ where: { gameId: game.id }, orderBy: { createdAt: 'asc' } })
    expect(commands.map((c) => c.status)).toEqual(['FAILED', 'CONFIRMED'])
    await new Promise((r) => setTimeout(r, 250))
    expect(mock.botMoves).toHaveLength(1) // exactly one move reached the board
  })

  it('fails the session, for a person to look at, when Lichess keeps refusing', async () => {
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    mock.failNext(10, 400, { path: /\/move\// })
    mock.playStreamerMove('game1', 'e2e4')

    await waitForStatus(app, token, sessionId, 'FAILED')
    const prisma = app.app.get(PrismaService)
    const game = await dbGame(app, sessionId)
    expect(await prisma.round.count({ where: { gameId: game.id, status: 'SKIPPED' } })).toBe(3)
    expect(mock.botMoves).toEqual([])
  })
})

describe('repeated Lichess events', () => {
  it('does not send a move again when the same position is announced while the move is awaiting confirmation', async () => {
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    mock.suppressStatePush = true // Lichess accepts the bot's move but we have not heard about it yet
    mock.playStreamerMove('game1', 'e2e4')
    mock.emitState('game1') // announce only the streamer's move
    await vi.waitFor(() => expect(mock.botMoves).toEqual(['game1:e7e5']), { timeout: 4000 })
    const prisma = app.app.get(PrismaService)
    const game = await dbGame(app, sessionId)

    // Meanwhile Lichess repeats the earlier position (as it does for a draw offer, say).
    mock.emitState('game1', ['e2e4'])
    mock.emitState('game1', ['e2e4'])
    await new Promise((r) => setTimeout(r, 300))
    expect(mock.botMoves).toEqual(['game1:e7e5'])
    expect(await prisma.moveCommand.findFirstOrThrow({ where: { gameId: game.id } })).toMatchObject({ status: 'SENT', attempts: 1 })
    expect(await statusOf(app, token, sessionId)).toBe('MOVE_SUBMITTING')

    // The real state finally arrives and settles everything.
    mock.suppressStatePush = false
    mock.emitState('game1')
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
    expect(await prisma.moveCommand.findFirstOrThrow({ where: { gameId: game.id } })).toMatchObject({ status: 'CONFIRMED' })
    expect(mock.botMoves).toHaveLength(1)
  })
})

describe('pause, resume and stop', () => {
  it('records moves while paused but does not answer until resumed', async () => {
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    await request(app.url).post(`/api/sessions/${sessionId}/pause`).set('Authorization', `Bearer ${token}`).expect(200)
    mock.playStreamerMove('game1', 'e2e4')
    await vi.waitFor(async () => expect((await dbGame(app, sessionId)).currentFen).toContain(' b '))
    await new Promise((r) => setTimeout(r, 250))
    expect(mock.botMoves).toEqual([])
    expect(await statusOf(app, token, sessionId)).toBe('PAUSED')

    const resumed = await request(app.url).post(`/api/sessions/${sessionId}/resume`).set('Authorization', `Bearer ${token}`).expect(200)
    expect(resumed.body.session.status).toBe('AUDIENCE_TURN')
    await vi.waitFor(() => expect(mock.botMoves).toEqual(['game1:e7e5']), { timeout: 4000 })
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
  })

  it('stopping a session ends its Lichess game and stops following it', async () => {
    const app = await startApp()
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    await request(app.url).post(`/api/sessions/${sessionId}/stop`).set('Authorization', `Bearer ${token}`).expect(200)

    await vi.waitFor(() => expect(mock.games.get('game1')?.status).toBe('aborted'))
    expect(await statusOf(app, token, sessionId)).toBe('ABORTED')
    expect((await dbGame(app, sessionId)).status).toBe('ABORTED')
  })
})

describe('restart recovery', () => {
  it('after a crash with the move selected but not sent, the new process sends it once', async () => {
    const first = await startApp({ retryDelayMs: 60_000 })
    const token = await signIn(first)
    const sessionId = await createSession(first, token)
    await startGame(first, token, sessionId)
    await waitForStatus(first, token, sessionId, 'STREAMER_TURN')

    // Lichess is unreachable for moves: the command is written but never sent.
    mock.failNext(100, 503, { path: /\/move\// })
    mock.playStreamerMove('game1', 'e2e4')
    const prisma = first.app.get(PrismaService)
    const game = await dbGame(first, sessionId)
    await vi.waitFor(async () => {
      expect(await prisma.moveCommand.findFirstOrThrow({ where: { gameId: game.id } })).toMatchObject({ status: 'PENDING', attempts: 1 })
    }, { timeout: 4000 })
    expect(await statusOf(first, token, sessionId)).toBe('MOVE_SUBMITTING')
    expect(mock.botMoves).toEqual([])

    await first.close() // "crash"
    apps = apps.filter((a) => a !== first)
    mock.clearFailures()

    const second = await startApp()
    await vi.waitFor(() => expect(mock.botMoves).toEqual(['game1:e7e5']), { timeout: 4000 })
    await waitForStatus(second, token, sessionId, 'STREAMER_TURN')
    const commands = await second.app.get(PrismaService).moveCommand.findMany({ where: { gameId: game.id } })
    expect(commands).toHaveLength(1)
    expect(commands[0].status).toBe('CONFIRMED')
    expect(mock.botMoves).toHaveLength(1) // not resent after confirmation
  })

  it('after a crash with the move already played, the new process confirms it and does not send it again', async () => {
    const first = await startApp()
    const token = await signIn(first)
    const sessionId = await createSession(first, token)
    await startGame(first, token, sessionId)
    await waitForStatus(first, token, sessionId, 'STREAMER_TURN')
    mock.playStreamerMove('game1', 'e2e4')
    await vi.waitFor(() => expect(mock.botMoves).toHaveLength(1), { timeout: 4000 })
    await waitForStatus(first, token, sessionId, 'STREAMER_TURN')
    await first.close()
    apps = apps.filter((a) => a !== first)

    // Rewind our records to just before the process learnt that Lichess had the move.
    const prisma = new PrismaService(testConfig())
    await prisma.$connect()
    const game = await prisma.game.findFirstOrThrow({ where: { sessionId } })
    await prisma.round.updateMany({ where: { gameId: game.id }, data: { status: 'SUBMITTING' } })
    await prisma.moveCommand.updateMany({ where: { gameId: game.id }, data: { status: 'PENDING' } })
    await prisma.game.update({ where: { id: game.id }, data: { currentFen: replayMoves(null, ['e2e4']).fen } })
    await prisma.session.update({ where: { id: sessionId }, data: { status: 'MOVE_SUBMITTING' } })
    await prisma.$disconnect()

    const second = await startApp()
    await waitForStatus(second, token, sessionId, 'STREAMER_TURN')
    const p2 = second.app.get(PrismaService)
    await vi.waitFor(async () => {
      expect((await p2.round.findFirstOrThrow({ where: { gameId: game.id } })).status).toBe('CONFIRMED')
      expect((await p2.moveCommand.findFirstOrThrow({ where: { gameId: game.id } })).status).toBe('CONFIRMED')
    })
    expect(mock.botMoves).toHaveLength(1) // the move was never sent a second time
    expect(whoseTurn(replayMoves(null, mock.games.get('game1')!.moves).fen)).toBe('white')
  })

  it('a restarted process picks up a game that is waiting for the streamer', async () => {
    const first = await startApp()
    const token = await signIn(first)
    const sessionId = await createSession(first, token)
    await startGame(first, token, sessionId)
    await waitForStatus(first, token, sessionId, 'STREAMER_TURN')
    await first.close()
    apps = apps.filter((a) => a !== first)

    // The streamer moves while the API is down.
    mock.playStreamerMove('game1', 'e2e4')
    const second = await startApp()
    await vi.waitFor(() => expect(mock.botMoves).toEqual(['game1:e7e5']), { timeout: 4000 })
    await waitForStatus(second, token, sessionId, 'STREAMER_TURN')
  })
})

describe('without a Lichess token', () => {
  it('still sets sessions up to the point of waiting for a challenge', async () => {
    const app = await startTestApp()
    apps.push(app)
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await request(app.url).post(`/api/sessions/${sessionId}/start`).set('Authorization', `Bearer ${token}`).expect(200)
    await waitForStatus(app, token, sessionId, 'WAITING_FOR_LICHESS_CHALLENGE')
  })
})

describe('losing the Lichess game stream', () => {
  it('pauses when the stream gives up, keeps recording once it is back, and plays on after a resume', async () => {
    const app = await startTestApp({
      config: testConfig({ LICHESS_BOT_TOKEN: mock.token, LICHESS_BASE_URL: mock.url }),
      orchestrator: {
        retryDelayMs: 50,
        streamRetryMs: 100,
        clientOptions: { maxRetries: 0 },
        adapterOptions: { maxReconnects: 1, backoff: { baseMs: 5, maxMs: 10, jitter: 0 } },
      },
    })
    apps.push(app)
    const token = await signIn(app)
    const sessionId = await createSession(app, token)
    await startGame(app, token, sessionId)
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')

    // Lichess is unreachable for the game stream: more failures than the adapter will retry through.
    mock.failNext(3, 503, { path: /\/api\/bot\/game\/stream\// })
    mock.dropStreams()
    await waitForStatus(app, token, sessionId, 'PAUSED')
    const prisma = app.app.get(PrismaService)
    expect((await prisma.sessionTransition.findFirstOrThrow({ where: { sessionId, event: 'PAUSE' } })).reason).toMatch(/connection to Lichess/)

    // The streamer moved while we were blind. The reopened stream brings it in, but a paused session does not answer.
    mock.playStreamerMove('game1', 'e2e4')
    const game = await dbGame(app, sessionId)
    await vi.waitFor(async () => expect((await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).currentFen).toContain('4P3'), { timeout: 4000 })
    await new Promise((r) => setTimeout(r, 200))
    expect(mock.botMoves).toEqual([])

    await request(app.url).post(`/api/sessions/${sessionId}/resume`).set('Authorization', `Bearer ${token}`).expect(200)
    await vi.waitFor(() => expect(mock.botMoves).toHaveLength(1), { timeout: 4000 })
    await waitForStatus(app, token, sessionId, 'STREAMER_TURN')
  })
})
