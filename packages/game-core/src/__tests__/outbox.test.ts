import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PrismaClient } from '@crowdchess/database'
import { applyMove } from '@crowdchess/chess'
import { GameManager, MoveOutbox, START_FEN } from '../index.js'
import { TEST_DATABASE_URL } from './test-db.js'

const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL })
const outbox = new MoveOutbox(prisma)
const manager = new GameManager(prisma)
let userId: string

beforeAll(async () => {
  await prisma.$connect()
  userId = (await prisma.user.create({ data: { displayName: 'OutboxStreamer' } })).id
})
afterAll(async () => {
  await prisma.$disconnect()
})

async function newRound() {
  const session = await prisma.session.create({ data: { streamerUserId: userId, mode: 'DEMOCRACY', status: 'AUDIENCE_TURN' } })
  const game = await manager.createGame({ sessionId: session.id, platformGameId: 'x', fen: applyMove(START_FEN, 'e2e4') })
  const { round } = await manager.openRound(game.id)
  return { game, round }
}

describe('MoveOutbox', () => {
  it('enqueues a PENDING command', async () => {
    const { game, round } = await newRound()
    const cmd = await outbox.enqueue({ roundId: round.id, gameId: game.id, uci: 'e7e5' })
    expect(cmd).toMatchObject({ status: 'PENDING', uci: 'e7e5', attempts: 0 })
    expect(await outbox.unfinished(game.id)).toHaveLength(1)
  })

  it('is idempotent: a second enqueue never replaces the move already chosen', async () => {
    const { game, round } = await newRound()
    const first = await outbox.enqueue({ roundId: round.id, gameId: game.id, uci: 'e7e5' })
    const second = await outbox.enqueue({ roundId: round.id, gameId: game.id, uci: 'c7c5' })
    expect(second.id).toBe(first.id)
    expect(second.uci).toBe('e7e5')
    expect(await prisma.moveCommand.count({ where: { roundId: round.id } })).toBe(1)
  })

  it('allows only one command per round under concurrent enqueues', async () => {
    // Repeated, with many callers each time, because the race is intermittent.
    for (let attempt = 0; attempt < 8; attempt++) {
      const { game, round } = await newRound()
      const ucis = ['e7e5', 'c7c5', 'g8f6', 'b8c6', 'd7d5', 'a7a6']
      const results = await Promise.all(Array.from({ length: 16 }, (_, i) => outbox.enqueue({ roundId: round.id, gameId: game.id, uci: ucis[i % ucis.length] })))
      expect(new Set(results.map((r) => r.id)).size).toBe(1)
      expect(new Set(results.map((r) => r.uci)).size).toBe(1) // everyone sees the move that won
      expect(await prisma.moveCommand.count({ where: { roundId: round.id } })).toBe(1)
    }
  })

  it('markSent works once, then reports false', async () => {
    const { game, round } = await newRound()
    await outbox.enqueue({ roundId: round.id, gameId: game.id, uci: 'e7e5' })
    expect(await outbox.markSent(round.id)).toBe(true)
    expect(await outbox.markSent(round.id)).toBe(false)
    const cmd = await outbox.get(round.id)
    expect(cmd).toMatchObject({ status: 'SENT', attempts: 1 })
    expect(cmd!.sentAt).not.toBeNull()
  })

  it('a retryable error keeps the command PENDING and counts the attempt', async () => {
    const { game, round } = await newRound()
    await outbox.enqueue({ roundId: round.id, gameId: game.id, uci: 'e7e5' })
    await outbox.recordRetryableError(round.id, 'ECONNRESET')
    await outbox.recordRetryableError(round.id, 'ECONNRESET')
    expect(await outbox.get(round.id)).toMatchObject({ status: 'PENDING', attempts: 2, lastError: 'ECONNRESET' })
  })

  it('confirmed and failed commands are terminal and drop out of unfinished()', async () => {
    const a = await newRound()
    const b = await newRound()
    await outbox.enqueue({ roundId: a.round.id, gameId: a.game.id, uci: 'e7e5' })
    await outbox.enqueue({ roundId: b.round.id, gameId: b.game.id, uci: 'e7e5' })
    await outbox.markSent(a.round.id)
    await outbox.markConfirmed(a.round.id)
    await outbox.markFailed(b.round.id, 'Not your turn')

    expect((await outbox.get(a.round.id))!.status).toBe('CONFIRMED')
    expect(await outbox.get(b.round.id)).toMatchObject({ status: 'FAILED', lastError: 'Not your turn' })
    expect(await outbox.unfinished(a.game.id)).toEqual([])
    // terminal states do not change
    await outbox.markFailed(a.round.id, 'late')
    await outbox.markConfirmed(b.round.id)
    expect((await outbox.get(a.round.id))!.status).toBe('CONFIRMED')
    expect((await outbox.get(b.round.id))!.status).toBe('FAILED')
  })

  it('is deleted with its round', async () => {
    const { game, round } = await newRound()
    await outbox.enqueue({ roundId: round.id, gameId: game.id, uci: 'e7e5' })
    await prisma.round.delete({ where: { id: round.id } })
    expect(await outbox.get(round.id)).toBeNull()
  })
})
