import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fc from 'fast-check'
import { PrismaClient } from '@crowdchess/database'
import { applyMove, getLegalMoves, parseMove, whoseTurn } from '@crowdchess/chess'
import { createChaosStrategy } from '@crowdchess/modes'
import { CandidatePipeline, GameManager, START_FEN, type ParsedSubmission } from '../index.js'
import { TEST_DATABASE_URL } from './test-db.js'

const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL })
const manager = new GameManager(prisma)
const pipeline = new CandidatePipeline(prisma)
const AFTER_E4 = applyMove(START_FEN, 'e2e4')
let userId: string
let seq = 0

beforeAll(async () => {
  await prisma.$connect()
  userId = (await prisma.user.create({ data: { displayName: 'ChaosStreamer' } })).id
})
afterAll(async () => {
  await prisma.$disconnect()
})

const sub = (uci: string, viewerId: string, fen: string): ParsedSubmission => ({
  ok: true, messageId: `c-${++seq}`, viewerId, viewerDisplayName: viewerId, publishedAt: new Date(Date.now() + 1000), rawText: uci,
  canonicalUci: uci, san: parseMove(uci, fen).san, notation: 'uci', usedPrefix: false,
})

async function openRound(fen: string) {
  const session = await prisma.session.create({ data: { streamerUserId: userId, mode: 'CHAOS', status: 'AUDIENCE_TURN' } })
  const botColor = whoseTurn(fen) // the bot moves in this position
  const game = await prisma.game.create({ data: { sessionId: session.id, platformGameId: 'x', botColor, currentFen: fen } })
  const { round } = await manager.openRound(game.id, { mode: 'CHAOS' })
  return { game, round }
}

describe('Chaos through the game manager', () => {
  it('plays one of the proposed moves, and says how it was chosen', async () => {
    const { round } = await openRound(AFTER_E4)
    for (const [v, uci] of [['alice', 'e7e5'], ['bob', 'g8f6'], ['carol', 'c7c5']] as const) await pipeline.processSubmission(sub(uci, v, AFTER_E4), round.id)
    await manager.closeRound(round.id)
    const result = await manager.selectMove(round.id, createChaosStrategy({ random: () => 0.5 }))
    expect(result).toMatchObject({ outcome: 'SELECTED', uci: 'g8f6' }) // the middle third
    expect((await manager.getRound(round.id)).resultJson).toMatchObject({ reason: expect.stringContaining('picked at random from 3 moves') })
  })

  it('a viewer repeating a message gains nothing: the move is still one entry', async () => {
    const { round } = await openRound(AFTER_E4)
    for (let i = 0; i < 6; i++) await pipeline.processSubmission(sub('e7e5', 'spammer', AFTER_E4), round.id)
    await pipeline.processSubmission(sub('g8f6', 'bob', AFTER_E4), round.id)
    const candidates = await pipeline.getLegalCandidates(round.id)
    expect(candidates.map((c) => [c.canonicalUci, c.submissionCount])).toEqual([['e7e5', 1], ['g8f6', 1]])
    await manager.closeRound(round.id)
    // uniform: each of the two moves owns half the draw
    expect(await manager.selectMove(round.id, createChaosStrategy({ random: () => 0.49 }))).toMatchObject({ uci: 'e7e5' })
  })

  it('weighted: a move many viewers proposed is more likely, but only up to the cap', async () => {
    const { round } = await openRound(AFTER_E4)
    for (let i = 0; i < 10; i++) await pipeline.processSubmission(sub('e7e5', `fan${i}`, AFTER_E4), round.id)
    await pipeline.processSubmission(sub('g8f6', 'bob', AFTER_E4), round.id)
    await manager.closeRound(round.id)
    // weights: e5 min(10,3)=3, Nf6 1 → e5 owns 75% of the draw
    expect(await manager.selectMove(round.id, createChaosStrategy({ weighting: 'WEIGHTED', random: () => 0.74 }))).toMatchObject({ uci: 'e7e5' })
  })

  it('never plays an illegal move, even if the database holds one', async () => {
    const { round } = await openRound(AFTER_E4)
    await prisma.moveCandidate.create({ data: { roundId: round.id, viewerId: 'rogue', canonicalUci: 'e2e4', san: 'e4' } }) // not legal for Black
    await prisma.moveCandidate.create({ data: { roundId: round.id, viewerId: 'rogue2', canonicalUci: 'a1a8', san: 'x' } })
    await pipeline.processSubmission(sub('c7c5', 'alice', AFTER_E4), round.id)
    await manager.closeRound(round.id)
    for (const draw of [0, 0.5, 0.99]) {
      const fresh = await openRound(AFTER_E4)
      await prisma.moveCandidate.create({ data: { roundId: fresh.round.id, viewerId: 'rogue', canonicalUci: 'e2e4', san: 'e4' } })
      await pipeline.processSubmission(sub('c7c5', 'alice', AFTER_E4), fresh.round.id)
      await manager.closeRound(fresh.round.id)
      expect(await manager.selectMove(fresh.round.id, createChaosStrategy({ random: () => draw }))).toMatchObject({ outcome: 'SELECTED', uci: 'c7c5' })
    }
  })

  it('has nothing to pick when nothing legal was proposed', async () => {
    const { round } = await openRound(AFTER_E4)
    await prisma.moveCandidate.create({ data: { roundId: round.id, viewerId: 'rogue', canonicalUci: 'e2e4', san: 'e4' } })
    await manager.closeRound(round.id)
    expect(await manager.selectMove(round.id, createChaosStrategy())).toMatchObject({ outcome: 'NO_CANDIDATES' })
  })
})

describe('Chaos: the selected move is always legal (property)', () => {
  // Random positions reached by random play, with a random handful of legal moves proposed plus some junk.
  const position = fc.array(fc.nat(), { minLength: 1, maxLength: 24 }).map((picks) => {
    let fen = START_FEN
    for (const p of picks) {
      const legal = getLegalMoves(fen)
      if (legal.length === 0) break
      fen = applyMove(fen, legal[p % legal.length])
    }
    return fen
  })

  it('whatever the position, proposals, junk, weighting or draw', async () => {
    await fc.assert(
      fc.asyncProperty(
        position,
        fc.array(fc.nat(), { minLength: 1, maxLength: 6 }),
        fc.constantFrom('UNIFORM', 'WEIGHTED' as const),
        fc.double({ min: 0, max: 1, noNaN: true }),
        async (fen, picks, weighting, draw) => {
          const legal = getLegalMoves(fen)
          fc.pre(legal.length > 0)
          const { round } = await openRound(fen)
          const proposed = picks.map((p) => legal[p % legal.length])
          for (const [i, uci] of proposed.entries()) await pipeline.processSubmission(sub(uci, `v${i}`, fen), round.id)
          await prisma.moveCandidate.create({ data: { roundId: round.id, viewerId: 'junk', canonicalUci: 'h1h8', san: 'junk' } })
          await manager.closeRound(round.id)

          const result = await manager.selectMove(round.id, createChaosStrategy({ weighting, random: () => draw }))
          expect(result.outcome).toBe('SELECTED')
          if (result.outcome !== 'SELECTED') return
          expect(legal).toContain(result.uci)
          expect(proposed).toContain(result.uci)
        },
      ),
      { numRuns: 25 },
    )
  })
})
