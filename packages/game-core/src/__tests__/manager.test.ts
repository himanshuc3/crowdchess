import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { PrismaClient } from '@crowdchess/database'
import { RoundClosedEventSchema, RoundOpenedEventSchema } from '@crowdchess/contracts'
import { applyMove } from '@crowdchess/chess'
import type { GameModeStrategy } from '@crowdchess/modes'
import {
  GameManager,
  GameNotActiveError,
  InvalidRoundStateError,
  MAX_ROUND_ATTEMPTS,
  NotBotTurnError,
  RoundConflictError,
  START_FEN,
  type GameManagerEvent,
  type RoundTimer,
} from '../index.js'
import { TEST_DATABASE_URL } from './test-db.js'

const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL })

/** A timer the test fires by hand. */
class ManualTimer implements RoundTimer {
  callbacks = new Map<string, () => void>()
  async start(roundId: string, _closesAt: Date, onExpire: () => void) {
    this.callbacks.set(roundId, onExpire)
  }
  async cancel(roundId: string) {
    this.callbacks.delete(roundId)
  }
  fire(roundId: string) {
    this.callbacks.get(roundId)?.()
  }
}

/** Picks the move most viewers proposed (ties: first). Enough to exercise the manager. */
const mostSupported: GameModeStrategy = {
  mode: 'DEMOCRACY',
  select({ candidates }) {
    const best = [...candidates].sort((a, b) => b.submissionCount - a.submissionCount)[0]
    return { selected: true, candidateId: best.candidateId, canonicalUci: best.canonicalUci, reason: 'most support' }
  },
}

const AFTER_E4 = applyMove(START_FEN, 'e2e4') // black (the bot) to move, ply 1

let userId: string
let timer: ManualTimer
let manager: GameManager
let events: GameManagerEvent[]

beforeAll(async () => {
  await prisma.$connect()
  userId = (await prisma.user.create({ data: { displayName: 'ManagerStreamer' } })).id
})
afterAll(async () => {
  await prisma.$disconnect()
})
beforeEach(() => {
  timer = new ManualTimer()
  manager = new GameManager(prisma, timer)
  events = []
  manager.onEvent((e) => events.push(e))
})

async function newGame(fen = AFTER_E4) {
  const session = await prisma.session.create({
    data: { streamerUserId: userId, mode: 'DEMOCRACY', status: 'STREAMER_TURN' },
  })
  const game = await manager.createGame({ sessionId: session.id, platformGameId: 'abc', fen })
  return { session, game }
}

/** A move proposed by `supporters` different viewers (one row each). Returns the first row. */
async function addCandidate(roundId: string, uci: string, san: string, supporters = 1) {
  const first = await prisma.moveCandidate.create({ data: { roundId, viewerId: `v-${uci}`, canonicalUci: uci, san } })
  for (let i = 1; i < supporters; i++) {
    await prisma.moveCandidate.create({ data: { roundId, viewerId: `v-${uci}-${i}`, canonicalUci: uci, san } })
  }
  return first
}

describe('openRound', () => {
  it('opens an OPEN round for the bot turn, starts a timer and emits round.opened', async () => {
    const { game, session } = await newGame()
    const { round, created } = await manager.openRound(game.id, { durationMs: 20_000 })

    expect(created).toBe(true)
    expect(round).toMatchObject({ gameId: game.id, ply: 1, status: 'OPEN', mode: 'DEMOCRACY' })
    expect(round.closesAt!.getTime() - round.opensAt.getTime()).toBe(20_000)
    expect(timer.callbacks.has(round.id)).toBe(true)

    const opened = RoundOpenedEventSchema.parse(events[0])
    expect(opened).toMatchObject({ sessionId: session.id, roundId: round.id, ply: 1 })
  })

  it('is idempotent: a second call returns the same round and does not emit again', async () => {
    const { game } = await newGame()
    const first = await manager.openRound(game.id)
    const second = await manager.openRound(game.id)
    expect(second.created).toBe(false)
    expect(second.round.id).toBe(first.round.id)
    expect(await prisma.round.count({ where: { gameId: game.id } })).toBe(1)
    expect(events).toHaveLength(1)
  })

  it('allows only one round when opened concurrently', async () => {
    // The race is intermittent, so repeat it: several games, several openers each.
    for (let attempt = 0; attempt < 6; attempt++) {
      const { game } = await newGame()
      const results = await Promise.all(Array.from({ length: 8 }, () => manager.openRound(game.id)))
      expect(new Set(results.map((r) => r.round.id)).size).toBe(1)
      expect(results.filter((r) => r.created)).toHaveLength(1)
      expect(await prisma.round.count({ where: { gameId: game.id } })).toBe(1)
    }
  })


  it("refuses when it is the streamer's turn", async () => {
    const { game } = await newGame(START_FEN)
    await expect(manager.openRound(game.id)).rejects.toThrow(NotBotTurnError)
  })

  it('refuses when the game is not ACTIVE', async () => {
    const { game } = await newGame()
    await prisma.game.update({ where: { id: game.id }, data: { status: 'COMPLETED' } })
    await expect(manager.openRound(game.id)).rejects.toThrow(GameNotActiveError)
  })

  it('does not give the same ply a second round once the first has finished', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await manager.skipRound(round.id, 'test')
    await expect(manager.openRound(game.id)).rejects.toThrow(RoundConflictError)
  })

  it('asks the audience again for the same ply after Lichess refused the move, as a new attempt', async () => {
    const { game } = await newGame()
    const first = (await manager.openRound(game.id)).round
    await manager.skipRound(first.id, 'LICHESS_REJECTED')

    const { round: second, created } = await manager.openRound(game.id)
    expect(created).toBe(true)
    expect(second).toMatchObject({ ply: 1, attempt: 2, status: 'OPEN' })
    expect(second.id).not.toBe(first.id)

    // And opening again while that attempt is open is still a no-op.
    expect((await manager.openRound(game.id)).round.id).toBe(second.id)
  })

  it(`stops asking after ${MAX_ROUND_ATTEMPTS} refused attempts`, async () => {
    const { game } = await newGame()
    for (let i = 1; i <= MAX_ROUND_ATTEMPTS; i++) {
      const { round } = await manager.openRound(game.id)
      expect(round.attempt).toBe(i)
      await manager.skipRound(round.id, 'LICHESS_REJECTED')
    }
    await expect(manager.openRound(game.id)).rejects.toThrow(/refused 3 moves/)
  })

  it('does not reopen a ply whose round was skipped for another reason', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await manager.skipRound(round.id, 'POSITION_CHANGED')
    await expect(manager.openRound(game.id)).rejects.toThrow(RoundConflictError)
  })
})

describe('closeRound', () => {
  it('closes an OPEN round, cancels its timer and emits round.closed', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    const closed = await manager.closeRound(round.id)

    expect(closed.status).toBe('CLOSED')
    expect(timer.callbacks.has(round.id)).toBe(false)
    const event = RoundClosedEventSchema.parse(events.at(-1))
    expect(event).toMatchObject({ roundId: round.id, status: 'CLOSED', selectedMove: null })
  })

  it('is idempotent: closing twice changes nothing and emits once', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await manager.closeRound(round.id)
    const again = await manager.closeRound(round.id)
    expect(again.status).toBe('CLOSED')
    expect(events.filter((e) => e.type === 'round.closed')).toHaveLength(1)
  })

  it('is triggered by the timer', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    timer.fire(round.id)
    await expect.poll(async () => (await manager.getRound(round.id)).status).toBe('CLOSED')
  })

  it('does not reopen a round that is already further along', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await manager.skipRound(round.id, 'test')
    expect((await manager.closeRound(round.id)).status).toBe('SKIPPED')
  })
})

describe('selectMove', () => {
  it('selects the winning candidate and moves the round to SUBMITTING', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await addCandidate(round.id, 'e7e5', 'e5', 1)
    await addCandidate(round.id, 'c7c5', 'c5', 3)
    await manager.closeRound(round.id)

    const result = await manager.selectMove(round.id, mostSupported)
    expect(result).toMatchObject({ outcome: 'SELECTED', uci: 'c7c5', san: 'c5', fen: AFTER_E4 })

    const stored = await manager.getRound(round.id)
    expect(stored).toMatchObject({ status: 'SUBMITTING', selectedMove: 'c7c5' })
    const event = RoundClosedEventSchema.parse(events.at(-1))
    expect(event).toMatchObject({ status: 'SUBMITTING', selectedMove: 'c7c5', selectedSan: 'c5' })
  })

  it('is idempotent: selecting again returns the same move without calling the strategy', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await addCandidate(round.id, 'e7e5', 'e5', 1)
    await manager.closeRound(round.id)
    await manager.selectMove(round.id, mostSupported)

    let calls = 0
    const counting: GameModeStrategy = { mode: 'DEMOCRACY', select: (c) => (calls++, mostSupported.select(c)) }
    const again = await manager.selectMove(round.id, counting)
    expect(again).toMatchObject({ outcome: 'ALREADY_SELECTED', uci: 'e7e5', san: 'e5' })
    expect(calls).toBe(0)
  })

  it('requires the round to be CLOSED', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await expect(manager.selectMove(round.id, mostSupported)).rejects.toThrow(InvalidRoundStateError)
  })

  it('expires the round when there are no candidates', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await manager.closeRound(round.id)
    expect(await manager.selectMove(round.id, mostSupported)).toEqual({ outcome: 'NO_CANDIDATES', roundId: round.id })
    expect((await manager.getRound(round.id)).status).toBe('EXPIRED')
  })

  it('re-validates against the current position: illegal candidates never reach the strategy', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await addCandidate(round.id, 'e2e4', 'e4') // legal only for White, so illegal here
    const legal = await addCandidate(round.id, 'g8f6', 'Nf6')
    await manager.closeRound(round.id)

    const seen: string[] = []
    const spy: GameModeStrategy = {
      mode: 'DEMOCRACY',
      select(ctx) {
        seen.push(...ctx.candidates.map((c) => c.canonicalUci))
        return { selected: true, candidateId: legal.id, canonicalUci: 'g8f6', reason: 'only one' }
      },
    }
    const result = await manager.selectMove(round.id, spy)
    expect(seen).toEqual(['g8f6'])
    expect(result).toMatchObject({ outcome: 'SELECTED', uci: 'g8f6' })
  })

  it('rejects a strategy that returns an illegal move', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    const c = await addCandidate(round.id, 'e7e5', 'e5')
    await manager.closeRound(round.id)
    const rogue: GameModeStrategy = {
      mode: 'DEMOCRACY',
      select: () => ({ selected: true, candidateId: c.id, canonicalUci: 'a1a8', reason: 'bug' }),
    }
    expect(await manager.selectMove(round.id, rogue)).toEqual({ outcome: 'INVALID_SELECTION', roundId: round.id })
    const stored = await manager.getRound(round.id)
    expect(stored).toMatchObject({ status: 'SKIPPED', selectedMove: null })
  })

  it('treats the round as stale if the position changed before selection', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await addCandidate(round.id, 'e7e5', 'e5')
    await manager.closeRound(round.id)
    // Position moves on without going through syncPosition (e.g. a missed event).
    await prisma.game.update({
      where: { id: game.id },
      data: { currentFen: applyMove(applyMove(AFTER_E4, 'e7e5'), 'g1f3') },
    })
    expect(await manager.selectMove(round.id, mostSupported)).toEqual({ outcome: 'STALE', roundId: round.id })
    expect((await manager.getRound(round.id)).status).toBe('SKIPPED')
  })
})

describe('syncPosition: streamer moves during a round', () => {
  it('skips the open round, discards its candidates, and cancels the timer', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await addCandidate(round.id, 'e7e5', 'e5', 2)

    // The streamer takes back ground: a new position at a different ply arrives.
    const result = await manager.syncPosition(game.id, applyMove(applyMove(AFTER_E4, 'e7e5'), 'g1f3'))

    expect(result.skippedRoundIds).toEqual([round.id])
    expect((await manager.getRound(round.id)).status).toBe('SKIPPED')
    expect(timer.callbacks.has(round.id)).toBe(false)
    const candidates = await prisma.moveCandidate.findMany({ where: { roundId: round.id } })
    expect(candidates.every((c) => !c.valid)).toBe(true)
    expect(RoundClosedEventSchema.parse(events.at(-1)).status).toBe('SKIPPED')
  })

  it('does nothing to the round when the same position is reported again', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    const result = await manager.syncPosition(game.id, AFTER_E4)
    expect(result).toEqual({ confirmedRoundId: null, skippedRoundIds: [] })
    expect((await manager.getRound(round.id)).status).toBe('OPEN')
  })

  it('stores the new position on the game', async () => {
    const { game } = await newGame()
    const next = applyMove(AFTER_E4, 'e7e5')
    await manager.syncPosition(game.id, next)
    expect((await manager.getGame(game.id)).currentFen).toBe(next)
  })

  it('a stale selection afterwards is refused, and a fresh round can open on the new turn', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await manager.closeRound(round.id)
    // Streamer-side change: position resets to a later bot turn.
    const later = applyMove(applyMove(applyMove(AFTER_E4, 'e7e5'), 'g1f3'), 'b8c6') // white to move
    const botTurn = applyMove(later, 'f1c4') // black to move, ply 5
    await manager.syncPosition(game.id, botTurn)
    expect((await manager.getRound(round.id)).status).toBe('SKIPPED')
    const next = await manager.openRound(game.id)
    expect(next.created).toBe(true)
    expect(next.round.ply).toBe(5)
  })
})

describe('syncPosition: confirming the bot move', () => {
  async function submitting() {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await addCandidate(round.id, 'e7e5', 'e5', 1)
    await manager.closeRound(round.id)
    await manager.selectMove(round.id, mostSupported)
    return { game, round }
  }

  it('confirms a SUBMITTING round when its move appears in the position', async () => {
    const { game, round } = await submitting()
    const result = await manager.syncPosition(game.id, applyMove(AFTER_E4, 'e7e5'))
    expect(result.confirmedRoundId).toBe(round.id)
    expect((await manager.getRound(round.id)).status).toBe('CONFIRMED')
    expect(await manager.getActiveRound(game.id)).toBeNull()
  })

  it('leaves SUBMITTING alone while the position has not changed', async () => {
    const { game, round } = await submitting()
    const result = await manager.syncPosition(game.id, AFTER_E4)
    expect(result.confirmedRoundId).toBeNull()
    expect((await manager.getRound(round.id)).status).toBe('SUBMITTING')
  })

  it('skips the round if the position moved on with a different move', async () => {
    const { game, round } = await submitting()
    const result = await manager.syncPosition(game.id, applyMove(AFTER_E4, 'c7c5'))
    expect(result.skippedRoundIds).toEqual([round.id])
  })

  it('confirmRound is idempotent', async () => {
    const { round } = await submitting()
    await manager.confirmRound(round.id)
    expect((await manager.confirmRound(round.id)).status).toBe('CONFIRMED')
    expect(events.filter((e) => e.type === 'round.closed' && e.status === 'CONFIRMED')).toHaveLength(1)
  })
})

describe('deadlines and the one-time extension', () => {
  let clock: Date
  let timed: GameManager
  const events: GameManagerEvent[] = []

  beforeEach(() => {
    clock = new Date()
    timed = new GameManager(prisma, timer, () => clock)
    events.length = 0
    timed.onEvent((e) => events.push(e))
  })
  const advance = (ms: number) => (clock = new Date(clock.getTime() + ms))

  async function open(graceMs = 5_000) {
    const session = await prisma.session.create({ data: { streamerUserId: userId, mode: 'DEMOCRACY', status: 'AUDIENCE_TURN' } })
    const game = await timed.createGame({ sessionId: session.id, platformGameId: 'g', fen: AFTER_E4 })
    const { round } = await timed.openRound(game.id, { durationMs: 20_000, graceMs })
    return { game, round }
  }
  const candidate = (roundId: string, viewerId: string) =>
    prisma.moveCandidate.create({ data: { roundId, viewerId, canonicalUci: 'e7e5', san: 'e5' } })

  it('does nothing before the deadline', async () => {
    const { round } = await open()
    advance(10_000)
    expect(await timed.settleDeadline(round.id, 5_000)).toMatchObject({ action: 'NONE', round: { status: 'OPEN' } })
  })

  it('closes at the deadline when the audience has proposed something', async () => {
    const { round } = await open()
    await candidate(round.id, 'alice')
    advance(20_001)
    expect(await timed.settleDeadline(round.id, 5_000)).toMatchObject({ action: 'CLOSED', round: { status: 'CLOSED' } })
  })

  it('with no audience moves, extends once by the grace period instead of closing', async () => {
    const { round } = await open()
    advance(20_001)
    const settled = await timed.settleDeadline(round.id, 5_000)
    expect(settled.action).toBe('EXTENDED')
    expect(settled.round.status).toBe('OPEN')
    expect(settled.round.closesAt!.getTime()).toBe(clock.getTime() + 5_000)
    const extended = events.find((e) => e.type === 'round.extended')
    expect(extended).toMatchObject({ roundId: round.id, closesAt: settled.round.closesAt!.toISOString() })
    expect(timer.callbacks.has(round.id)).toBe(true) // re-armed for the new deadline
  })

  it('the extension happens only once: the next deadline closes the round', async () => {
    const { round } = await open()
    advance(20_001)
    await timed.settleDeadline(round.id, 5_000)
    expect(await timed.settleDeadline(round.id, 5_000)).toMatchObject({ action: 'NONE' }) // new deadline not reached
    advance(5_001)
    expect(await timed.settleDeadline(round.id, 5_000)).toMatchObject({ action: 'CLOSED' })
    expect(events.filter((e) => e.type === 'round.extended')).toHaveLength(1)
  })

  it('a move arriving during the extension is kept, and the round then closes normally', async () => {
    const { round } = await open()
    advance(20_001)
    await timed.settleDeadline(round.id, 5_000)
    await candidate(round.id, 'late-viewer')
    advance(5_001)
    const closed = await timed.settleDeadline(round.id, 5_000)
    expect(closed.action).toBe('CLOSED')
    expect(await prisma.moveCandidate.count({ where: { roundId: round.id } })).toBe(1)
  })

  it('CrowdChess’s own fallback candidates do not count as the audience answering', async () => {
    const { round } = await open()
    await candidate(round.id, 'bot:fallback')
    advance(20_001)
    expect((await timed.settleDeadline(round.id, 5_000)).action).toBe('EXTENDED')
  })

  it('without a grace period it just closes', async () => {
    const { round } = await open(0)
    advance(20_001)
    expect((await timed.settleDeadline(round.id, 0)).action).toBe('CLOSED')
  })

  it('the round’s timer settles the deadline even if the clock lags the timer slightly', async () => {
    const { round } = await open(0)
    timer.fire(round.id) // fired "early" by the clock's reckoning
    await expect.poll(async () => (await timed.getRound(round.id)).status).toBe('CLOSED')
  })

  it('the round’s timer also extends when nobody has answered', async () => {
    const { round } = await open(5_000)
    timer.fire(round.id)
    await expect.poll(async () => events.some((e) => e.type === 'round.extended')).toBe(true)
    expect((await timed.getRound(round.id)).status).toBe('OPEN')
  })

  it('settling a round that is already closed or finished changes nothing', async () => {
    const { round } = await open()
    await timed.closeRound(round.id)
    advance(60_000)
    expect(await timed.settleDeadline(round.id, 5_000)).toMatchObject({ action: 'NONE', round: { status: 'CLOSED' } })
  })

  it('concurrent settlers extend exactly once', async () => {
    const { round } = await open()
    advance(20_001)
    const results = await Promise.all(Array.from({ length: 8 }, () => timed.settleDeadline(round.id, 5_000)))
    expect(results.filter((r) => r.action === 'EXTENDED')).toHaveLength(1)
    expect(events.filter((e) => e.type === 'round.extended')).toHaveLength(1)
    expect((await timed.getRound(round.id)).status).toBe('OPEN') // nobody closed it
  })

  it('extendRound refuses a second extension and a closed round', async () => {
    const { round } = await open()
    expect(await timed.extendRound(round.id, 1_000)).not.toBeNull()
    expect(await timed.extendRound(round.id, 1_000)).toBeNull()
    await timed.closeRound(round.id)
    const other = await open()
    await timed.closeRound(other.round.id)
    expect(await timed.extendRound(other.round.id, 1_000)).toBeNull()
  })
})
