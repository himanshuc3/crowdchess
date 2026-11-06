import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { PrismaClient } from '@crowdchess/database'
import { RoundClosedEventSchema, RoundOpenedEventSchema } from '@crowdchess/contracts'
import { applyMove } from '@crowdchess/chess'
import type { GameModeStrategy } from '@crowdchess/modes'
import {
  GameManager,
  GameNotActiveError,
  InvalidRoundStateError,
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

/** Picks the candidate with the most votes (ties: first). Enough to exercise the manager. */
const mostVoted: GameModeStrategy = {
  mode: 'DEMOCRACY',
  select({ candidates }) {
    const best = [...candidates].sort((a, b) => b.voteCount - a.voteCount)[0]
    return { selected: true, candidateId: best.candidateId, canonicalUci: best.canonicalUci, reason: 'most votes' }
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

async function addCandidate(roundId: string, uci: string, san: string, votes = 0) {
  const candidate = await prisma.moveCandidate.create({
    data: { roundId, viewerId: `v-${uci}`, canonicalUci: uci, san },
  })
  for (let i = 0; i < votes; i++) {
    await prisma.vote.create({ data: { roundId, viewerId: `${uci}-voter-${i}`, candidateId: candidate.id } })
  }
  return candidate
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
    const { game } = await newGame()
    const results = await Promise.all(Array.from({ length: 5 }, () => manager.openRound(game.id)))
    expect(new Set(results.map((r) => r.round.id)).size).toBe(1)
    expect(results.filter((r) => r.created)).toHaveLength(1)
    expect(await prisma.round.count({ where: { gameId: game.id } })).toBe(1)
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

    const result = await manager.selectMove(round.id, mostVoted)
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
    await manager.selectMove(round.id, mostVoted)

    let calls = 0
    const counting: GameModeStrategy = { mode: 'DEMOCRACY', select: (c) => (calls++, mostVoted.select(c)) }
    const again = await manager.selectMove(round.id, counting)
    expect(again).toMatchObject({ outcome: 'ALREADY_SELECTED', uci: 'e7e5', san: 'e5' })
    expect(calls).toBe(0)
  })

  it('requires the round to be CLOSED', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await expect(manager.selectMove(round.id, mostVoted)).rejects.toThrow(InvalidRoundStateError)
  })

  it('expires the round when there are no candidates', async () => {
    const { game } = await newGame()
    const { round } = await manager.openRound(game.id)
    await manager.closeRound(round.id)
    expect(await manager.selectMove(round.id, mostVoted)).toEqual({ outcome: 'NO_CANDIDATES', roundId: round.id })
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
    expect(await manager.selectMove(round.id, mostVoted)).toEqual({ outcome: 'STALE', roundId: round.id })
    expect((await manager.getRound(round.id)).status).toBe('SKIPPED')
  })
})

describe('syncPosition: streamer moves during a round', () => {
  it('skips the open round, discards its candidates and votes, and cancels the timer', async () => {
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
    expect(await prisma.vote.count({ where: { roundId: round.id } })).toBe(0)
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
    await manager.selectMove(round.id, mostVoted)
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
