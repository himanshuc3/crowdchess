import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { PrismaClient } from '@crowdchess/database'
import { applyMove, getLegalMoves } from '@crowdchess/chess'
import type { GameModeStrategy } from '@crowdchess/modes'
import {
  CandidatePipeline,
  ChatCommandParser,
  GameManager,
  InMemoryDedupCache,
  START_FEN,
  type DedupCache,
  type ParsedSubmission,
} from '../index.js'
import { TEST_DATABASE_URL } from './test-db.js'

const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL })
const manager = new GameManager(prisma)
const AFTER_E4 = applyMove(START_FEN, 'e2e4') // black (the audience's side) to move
let userId: string
let pipeline: CandidatePipeline
let seq = 0

beforeAll(async () => {
  await prisma.$connect()
  userId = (await prisma.user.create({ data: { displayName: 'PipelineStreamer' } })).id
})
afterAll(async () => {
  await prisma.$disconnect()
})
beforeEach(() => {
  pipeline = new CandidatePipeline(prisma)
})

async function openRound(settings: object = {}) {
  const session = await prisma.session.create({
    data: { streamerUserId: userId, mode: 'DEMOCRACY', status: 'AUDIENCE_TURN', settingsJson: settings },
  })
  const game = await manager.createGame({ sessionId: session.id, platformGameId: 'x', fen: AFTER_E4 })
  const { round } = await manager.openRound(game.id)
  return { session, game, round }
}

function sub(uci: string, viewerId = 'v1', overrides: Partial<ParsedSubmission> = {}): ParsedSubmission {
  const san = uci // the pipeline stores whatever SAN it is given; tests use the real parser where SAN matters
  return {
    ok: true,
    messageId: `msg-${++seq}`,
    viewerId,
    viewerDisplayName: `Name-${viewerId}`,
    publishedAt: new Date(Date.now() + 1000), // after the round opened
    rawText: uci,
    canonicalUci: uci,
    san,
    notation: 'uci',
    usedPrefix: false,
    ...overrides,
  }
}

describe('processSubmission: accepting', () => {
  it('stores a legal submission as a candidate plus a chat event', async () => {
    const { round } = await openRound()
    const s = sub('e7e5', 'alice')
    const outcome = await pipeline.processSubmission(s, round.id)

    expect(outcome).toMatchObject({ result: 'ACCEPTED', canonicalUci: 'e7e5', newMove: true, moveCount: 1 })
    const candidates = await prisma.moveCandidate.findMany({ where: { roundId: round.id } })
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({ viewerId: 'alice', canonicalUci: 'e7e5', valid: true })
    const events = await prisma.chatEvent.findMany({ where: { roundId: round.id } })
    expect(events).toMatchObject([{ platformMessageId: s.messageId, viewerPlatformId: 'alice', viewerDisplayName: 'Name-alice', parsedType: 'MOVE_SUBMISSION' }])
  })

  it('works with real parser output', async () => {
    const { round } = await openRound()
    const parser = new ChatCommandParser()
    const parsed = parser.parse({ messageId: 'yt-1', viewerId: 'UCa', viewerDisplayName: 'Alice', text: '!move Nf6', publishedAt: new Date(Date.now() + 1000) }, { fen: AFTER_E4 })
    if (!parsed.ok) throw new Error('parse failed')
    expect(await pipeline.processSubmission(parsed, round.id)).toMatchObject({ result: 'ACCEPTED', canonicalUci: 'g8f6', san: 'Nf6' })
  })

  it('counts the same move from different viewers together', async () => {
    const { round } = await openRound()
    const a = await pipeline.processSubmission(sub('e7e5', 'a'), round.id)
    const b = await pipeline.processSubmission(sub('e7e5', 'b'), round.id)
    const c = await pipeline.processSubmission(sub('c7c5', 'c'), round.id)
    expect(a).toMatchObject({ newMove: true, moveCount: 1 })
    expect(b).toMatchObject({ newMove: false, moveCount: 1 })
    expect(c).toMatchObject({ newMove: true, moveCount: 2 })

    const candidates = await pipeline.getLegalCandidates(round.id)
    expect(candidates.map((x) => [x.canonicalUci, x.submissionCount, x.submitterIds])).toEqual([
      ['e7e5', 2, ['a', 'b']],
      ['c7c5', 1, ['c']],
    ])
  })
})

describe('processSubmission: rejecting', () => {
  it('rejects a move that is not legal in the current position, storing nothing', async () => {
    const { round } = await openRound()
    expect(await pipeline.processSubmission(sub('e2e4'), round.id)).toMatchObject({ result: 'REJECTED_ILLEGAL' })
    expect(await prisma.moveCandidate.count({ where: { roundId: round.id } })).toBe(0)
    expect(await prisma.chatEvent.count({ where: { roundId: round.id } })).toBe(0)
  })

  it('rejects when the round is closed, skipped, or unknown', async () => {
    const { round } = await openRound()
    await manager.closeRound(round.id)
    expect(await pipeline.processSubmission(sub('e7e5'), round.id)).toMatchObject({ result: 'REJECTED_ROUND_CLOSED' })
    expect(await pipeline.processSubmission(sub('e7e5'), '00000000-0000-4000-8000-000000000000')).toMatchObject({ result: 'REJECTED_ROUND_CLOSED' })
    const other = await openRound()
    await manager.skipRound(other.round.id, 'test')
    expect(await pipeline.processSubmission(sub('e7e5'), other.round.id)).toMatchObject({ result: 'REJECTED_ROUND_CLOSED' })
  })

  it('rejects as stale when the game moved on under an open round', async () => {
    const { round, game } = await openRound()
    await prisma.game.update({ where: { id: game.id }, data: { currentFen: applyMove(applyMove(AFTER_E4, 'e7e5'), 'g1f3') } })
    expect(await pipeline.processSubmission(sub('e7e5'), round.id)).toMatchObject({ result: 'REJECTED_STALE' })
  })

  it('rejects a message sent before the round opened (an answer to an earlier position)', async () => {
    const { round } = await openRound()
    const early = sub('e7e5', 'v', { publishedAt: new Date(round.opensAt.getTime() - 5000) })
    expect(await pipeline.processSubmission(early, round.id)).toMatchObject({ result: 'REJECTED_STALE' })
  })

  it('re-validates against the position even if the parser saw an older one', async () => {
    const { round } = await openRound()
    // Legal for Black in the start position's mirror, but not here: c7c5 is fine, c2c4 is White's.
    expect(await pipeline.processSubmission(sub('c2c4'), round.id)).toMatchObject({ result: 'REJECTED_ILLEGAL' })
    expect(getLegalMoves(AFTER_E4)).toContain('c7c5')
  })
})

describe('processSubmission: duplicates', () => {
  it('rejects the same message id twice, from the cache and (with no cache) from the database', async () => {
    const { round } = await openRound()
    const s = sub('e7e5')
    expect((await pipeline.processSubmission(s, round.id)).result).toBe('ACCEPTED')
    expect(await pipeline.processSubmission(s, round.id)).toMatchObject({ result: 'REJECTED_DUPLICATE' })

    const noCache = new CandidatePipeline(prisma, { cache: { has: async () => false, add: async () => {} } })
    expect(await noCache.processSubmission(s, round.id)).toMatchObject({ result: 'REJECTED_DUPLICATE' })
    expect(await prisma.moveCandidate.count({ where: { roundId: round.id } })).toBe(1)
    expect(await prisma.chatEvent.count({ where: { roundId: round.id } })).toBe(1)
  })

  it('rejects the same viewer putting the same move forward again, keeping an audit record', async () => {
    const { round } = await openRound()
    await pipeline.processSubmission(sub('e7e5', 'alice'), round.id)
    const noCache = new CandidatePipeline(prisma, { cache: { has: async () => false, add: async () => {} } })
    const again = await noCache.processSubmission(sub('e7e5', 'alice'), round.id)
    expect(again).toMatchObject({ result: 'REJECTED_DUPLICATE' })
    expect(await prisma.moveCandidate.count({ where: { roundId: round.id } })).toBe(1)
    expect(await prisma.chatEvent.count({ where: { roundId: round.id } })).toBe(2)
  })

  it('handles the same message arriving concurrently: exactly one wins', async () => {
    const { round } = await openRound()
    const s = sub('e7e5')
    const fresh = () => new CandidatePipeline(prisma, { cache: { has: async () => false, add: async () => {} } })
    const results = await Promise.all(Array.from({ length: 10 }, () => fresh().processSubmission(s, round.id)))
    expect(results.filter((r) => r.result === 'ACCEPTED')).toHaveLength(1)
    expect(results.filter((r) => r.result === 'REJECTED_DUPLICATE')).toHaveLength(9)
    expect(await prisma.moveCandidate.count({ where: { roundId: round.id } })).toBe(1)
  })
})

describe('limits', () => {
  it('limits distinct moves per round, but still lets viewers back an existing move', async () => {
    const { round } = await openRound({ maxCandidatesPerRound: 2 })
    expect((await pipeline.processSubmission(sub('e7e5', 'a'), round.id)).result).toBe('ACCEPTED')
    expect((await pipeline.processSubmission(sub('c7c5', 'b'), round.id)).result).toBe('ACCEPTED')
    expect(await pipeline.processSubmission(sub('d7d5', 'c'), round.id)).toMatchObject({ result: 'REJECTED_ROUND_FULL' })
    expect(await pipeline.processSubmission(sub('e7e5', 'c'), round.id)).toMatchObject({ result: 'ACCEPTED', newMove: false })
    expect((await pipeline.getLegalCandidates(round.id)).map((c) => c.canonicalUci)).toEqual(['e7e5', 'c7c5'])
  })

  it('the round limit holds when many viewers submit at once', async () => {
    const { round } = await openRound({ maxCandidatesPerRound: 3 })
    const moves = getLegalMoves(AFTER_E4) // 20+ legal replies
    const submissions = Array.from({ length: 40 }, (_, i) => sub(moves[i % moves.length], `viewer-${i}`))
    const results = await Promise.all(submissions.map((s) => new CandidatePipeline(prisma).processSubmission(s, round.id)))

    const distinct = await prisma.moveCandidate.groupBy({ by: ['canonicalUci'], where: { roundId: round.id } })
    expect(distinct).toHaveLength(3)
    expect(results.filter((r) => r.result === 'ACCEPTED' && r.newMove)).toHaveLength(3)
    expect(results.filter((r) => r.result === 'REJECTED_ROUND_FULL').length).toBeGreaterThan(0)
  })
})

describe('a viewer backs one move at a time', () => {
  it('a new proposal replaces the viewer’s earlier one, and says what it replaced', async () => {
    const { round } = await openRound()
    expect(await pipeline.processSubmission(sub('e7e5', 'alice'), round.id)).toMatchObject({ result: 'ACCEPTED', replaced: null, moveCount: 1 })
    expect(await pipeline.processSubmission(sub('c7c5', 'alice'), round.id)).toMatchObject({ result: 'ACCEPTED', replaced: 'e7e5', newMove: true, moveCount: 1 })

    const candidates = await pipeline.getLegalCandidates(round.id)
    expect(candidates.map((c) => [c.canonicalUci, c.submissionCount])).toEqual([['c7c5', 1]])
    // the earlier proposal is kept for the record, but no longer counts
    expect(await prisma.moveCandidate.findMany({ where: { roundId: round.id, viewerId: 'alice' }, orderBy: { createdAt: 'asc' } })).toMatchObject([
      { canonicalUci: 'e7e5', valid: false },
      { canonicalUci: 'c7c5', valid: true },
    ])
  })

  it('support moves with the viewer: the move they left loses one, the one they joined gains one', async () => {
    const { round } = await openRound()
    for (const [uci, who] of [['e7e5', 'a'], ['e7e5', 'b'], ['e7e5', 'c'], ['c7c5', 'd']] as const) await pipeline.processSubmission(sub(uci, who), round.id)
    expect((await pipeline.getLegalCandidates(round.id)).map((c) => [c.canonicalUci, c.submissionCount])).toEqual([['e7e5', 3], ['c7c5', 1]])

    await pipeline.processSubmission(sub('c7c5', 'a'), round.id)
    await pipeline.processSubmission(sub('c7c5', 'b'), round.id)
    expect((await pipeline.getLegalCandidates(round.id)).map((c) => [c.canonicalUci, c.submissionCount])).toEqual([['e7e5', 1], ['c7c5', 3]])
  })

  it('a move nobody backs any more disappears from the list', async () => {
    const { round } = await openRound()
    await pipeline.processSubmission(sub('e7e5', 'alice'), round.id)
    await pipeline.processSubmission(sub('c7c5', 'alice'), round.id)
    expect((await pipeline.getLegalCandidates(round.id)).map((c) => c.canonicalUci)).toEqual(['c7c5'])
  })

  it('going back to an earlier move works (and is not a duplicate)', async () => {
    const { round } = await openRound()
    await pipeline.processSubmission(sub('e7e5', 'alice'), round.id)
    await pipeline.processSubmission(sub('c7c5', 'alice'), round.id)
    expect(await pipeline.processSubmission(sub('e7e5', 'alice'), round.id)).toMatchObject({ result: 'ACCEPTED', replaced: 'c7c5' })
    expect((await pipeline.getLegalCandidates(round.id)).map((c) => [c.canonicalUci, c.submissionCount])).toEqual([['e7e5', 1]])
    expect(await prisma.moveCandidate.count({ where: { roundId: round.id, viewerId: 'alice' } })).toBe(2) // reused, not duplicated
    expect(await prisma.moveCandidate.count({ where: { roundId: round.id, viewerId: 'alice', valid: true } })).toBe(1)
  })

  it('switching can free a place in a full round', async () => {
    const { round } = await openRound({ maxCandidatesPerRound: 2 })
    await pipeline.processSubmission(sub('e7e5', 'a'), round.id)
    await pipeline.processSubmission(sub('c7c5', 'b'), round.id)
    expect(await pipeline.processSubmission(sub('d7d5', 'c'), round.id)).toMatchObject({ result: 'REJECTED_ROUND_FULL' })
    // a is the only one backing e5; moving to c5 removes e5 from the list, so there is room again
    expect(await pipeline.processSubmission(sub('c7c5', 'a'), round.id)).toMatchObject({ result: 'ACCEPTED', moveCount: 1 })
    expect(await pipeline.processSubmission(sub('d7d5', 'c'), round.id)).toMatchObject({ result: 'ACCEPTED', newMove: true, moveCount: 2 })
  })

  it('replacing a proposal with a new move in a full round is allowed when it frees its own place', async () => {
    const { round } = await openRound({ maxCandidatesPerRound: 1 })
    await pipeline.processSubmission(sub('e7e5', 'alice'), round.id)
    expect(await pipeline.processSubmission(sub('c7c5', 'alice'), round.id)).toMatchObject({ result: 'ACCEPTED', moveCount: 1 })
    expect(await pipeline.processSubmission(sub('d7d5', 'bob'), round.id)).toMatchObject({ result: 'REJECTED_ROUND_FULL' })
  })

  it('a viewer submitting many different moves at once ends up backing exactly one', async () => {
    const { round } = await openRound()
    const moves = getLegalMoves(AFTER_E4).slice(0, 12)
    const results = await Promise.all(moves.map((m) => new CandidatePipeline(prisma).processSubmission(sub(m, 'flip-flopper'), round.id)))
    expect(results.every((r) => r.result === 'ACCEPTED')).toBe(true)
    expect(await prisma.moveCandidate.count({ where: { roundId: round.id, viewerId: 'flip-flopper', valid: true } })).toBe(1)
    const total = (await pipeline.getLegalCandidates(round.id)).reduce((n, c) => n + c.submissionCount, 0)
    expect(total).toBe(1)
  })

  it('the same move from many viewers is how the audience agrees', async () => {
    const { round } = await openRound()
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => new CandidatePipeline(prisma).processSubmission(sub('e7e5', `viewer-${i}`), round.id)))
    expect(results.filter((r) => r.result === 'ACCEPTED' && r.newMove)).toHaveLength(1)
    expect((await pipeline.getLegalCandidates(round.id)).map((c) => [c.canonicalUci, c.submissionCount])).toEqual([['e7e5', 10]])
  })
})

describe('streamer moves during a round', () => {
  it('stale candidates stop counting once the round is skipped, and new submissions are refused', async () => {
    const { round, game } = await openRound()
    await pipeline.processSubmission(sub('e7e5', 'a'), round.id)
    await manager.syncPosition(game.id, applyMove(applyMove(AFTER_E4, 'e7e5'), 'g1f3'))
    expect(await pipeline.getLegalCandidates(round.id)).toEqual([])
    expect(await pipeline.processSubmission(sub('c7c5', 'b'), round.id)).toMatchObject({ result: 'REJECTED_ROUND_CLOSED' })
  })
})

describe('reading candidates', () => {
  it('getSubmitters lists who is backing each move now, with display names', async () => {
    const { round } = await openRound()
    await pipeline.processSubmission(sub('e7e5', 'a'), round.id)
    await pipeline.processSubmission(sub('e7e5', 'b'), round.id)
    await pipeline.processSubmission(sub('c7c5', 'c'), round.id)
    await pipeline.processSubmission(sub('c7c5', 'a'), round.id) // a switches from e5 to c5
    expect(await pipeline.getSubmitters(round.id)).toEqual([
      { canonicalUci: 'e7e5', san: 'e7e5', submitters: [{ viewerId: 'b', displayName: 'Name-b' }] },
      { canonicalUci: 'c7c5', san: 'c7c5', submitters: [{ viewerId: 'c', displayName: 'Name-c' }, { viewerId: 'a', displayName: 'Name-a' }] },
    ])
  })

  it('returns an empty list for a round with nothing in it', async () => {
    const { round } = await openRound()
    expect(await pipeline.getLegalCandidates(round.id)).toEqual([])
    expect(await pipeline.getSubmitters(round.id)).toEqual([])
  })
})

describe('the cache', () => {
  it('only learns about submissions after they are stored', async () => {
    const added: string[] = []
    const spy: DedupCache = { has: async () => false, add: async (k) => void added.push(k) }
    const { round } = await openRound()
    const p = new CandidatePipeline(prisma, { cache: spy })

    await p.processSubmission(sub('e2e4'), round.id) // illegal → rejected
    expect(added).toEqual([])
    const ok = sub('e7e5', 'alice')
    await p.processSubmission(ok, round.id)
    expect(added).toEqual([`msg:${ok.messageId}`])
  })

  it('a cache that fails does not stop submissions from being processed', async () => {
    const broken: DedupCache = {
      has: async () => {
        throw new Error('redis down')
      },
      add: async () => {
        throw new Error('redis down')
      },
    }
    const { round } = await openRound()
    const p = new CandidatePipeline(prisma, { cache: broken })
    expect((await p.processSubmission(sub('e7e5'), round.id)).result).toBe('ACCEPTED')
  })

  it('InMemoryDedupCache expires entries and stays bounded', async () => {
    let now = 0
    const cache = new InMemoryDedupCache(3, () => now)
    await cache.add('a', 100)
    expect(await cache.has('a')).toBe(true)
    now = 101
    expect(await cache.has('a')).toBe(false)
    for (const k of ['b', 'c', 'd', 'e']) await cache.add(k, 1000)
    expect(cache.size).toBe(3)
    expect(await cache.has('b')).toBe(false) // evicted, oldest first
  })
})

describe('selection sees one entry per move', () => {
  it('aggregates viewers who put forward the same move before handing candidates to the strategy', async () => {
    const { round } = await openRound()
    await pipeline.processSubmission(sub('e7e5', 'a'), round.id)
    await pipeline.processSubmission(sub('e7e5', 'b'), round.id)
    await pipeline.processSubmission(sub('c7c5', 'c'), round.id)
    await manager.closeRound(round.id)

    let seen: { canonicalUci: string; submissionCount: number }[] = []
    const mostSubmitted: GameModeStrategy = {
      mode: 'DEMOCRACY',
      select({ candidates }) {
        seen = candidates.map((c) => ({ canonicalUci: c.canonicalUci, submissionCount: c.submissionCount }))
        const best = [...candidates].sort((x, y) => y.submissionCount - x.submissionCount)[0]
        return { selected: true, candidateId: best.candidateId, canonicalUci: best.canonicalUci, reason: 'most submitted' }
      },
    }
    const result = await manager.selectMove(round.id, mostSubmitted)
    expect(seen).toEqual([{ canonicalUci: 'e7e5', submissionCount: 2 }, { canonicalUci: 'c7c5', submissionCount: 1 }])
    expect(result).toMatchObject({ outcome: 'SELECTED', uci: 'e7e5' })
  })
})
