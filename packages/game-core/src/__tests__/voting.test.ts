import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { PrismaClient } from '@crowdchess/database'
import { applyMove } from '@crowdchess/chess'
import { createDemocracyStrategy } from '@crowdchess/modes'
import {
  CandidatePipeline,
  GameManager,
  START_FEN,
  VoteService,
  type ParsedSubmission,
  type ParsedVote,
} from '../index.js'
import { TEST_DATABASE_URL } from './test-db.js'

const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL })
const manager = new GameManager(prisma)
const AFTER_E4 = applyMove(START_FEN, 'e2e4')
let userId: string
let pipeline: CandidatePipeline
let voting: VoteService
let seq = 0

beforeAll(async () => {
  await prisma.$connect()
  userId = (await prisma.user.create({ data: { displayName: 'VotingStreamer' } })).id
})
afterAll(async () => {
  await prisma.$disconnect()
})
beforeEach(() => {
  pipeline = new CandidatePipeline(prisma)
  voting = new VoteService(prisma)
})

async function openRound(settings: object = {}, mode: 'DEMOCRACY' | 'BATTLE_ROYALE' = 'DEMOCRACY') {
  const session = await prisma.session.create({ data: { streamerUserId: userId, mode, status: 'AUDIENCE_TURN', settingsJson: settings } })
  const game = await manager.createGame({ sessionId: session.id, platformGameId: 'x', fen: AFTER_E4 })
  const { round } = await manager.openRound(game.id, { mode })
  return { game, round }
}

const later = () => new Date(Date.now() + 1000)
function propose(uci: string, viewerId: string): ParsedSubmission {
  return { ok: true, kind: 'MOVE', messageId: `p-${++seq}`, viewerId, viewerDisplayName: viewerId, publishedAt: later(), rawText: uci, canonicalUci: uci, san: uci, notation: 'uci', usedPrefix: false }
}
function vote(target: ParsedVote['target'], viewerId: string, overrides: Partial<ParsedVote> = {}): ParsedVote {
  return { ok: true, kind: 'VOTE', messageId: `v-${++seq}`, viewerId, viewerDisplayName: viewerId, publishedAt: later(), rawText: 'vote', target, ...overrides }
}
const byIndex = (index: number): ParsedVote['target'] => ({ type: 'index', index })
const byMove = (canonicalUci: string): ParsedVote['target'] => ({ type: 'move', canonicalUci, san: canonicalUci })

async function tally(roundId: string) {
  return Object.fromEntries((await pipeline.getLegalCandidates(roundId)).map((c) => [c.canonicalUci, c.voteCount]))
}

describe('proposing a move is also a vote for it', () => {
  it('records a vote for each proposer, and joins viewers who propose the same move', async () => {
    const { round } = await openRound()
    expect(await pipeline.processSubmission(propose('e7e5', 'alice'), round.id)).toMatchObject({ result: 'ACCEPTED', voted: true })
    await pipeline.processSubmission(propose('e7e5', 'bob'), round.id)
    await pipeline.processSubmission(propose('g8f6', 'carol'), round.id)
    expect(await tally(round.id)).toEqual({ e7e5: 2, g8f6: 1 })
    expect(await prisma.vote.count({ where: { roundId: round.id } })).toBe(3)
  })

  it('a viewer’s latest proposal is their vote, so a viewer never has more than one', async () => {
    const { round } = await openRound()
    await pipeline.processSubmission(propose('e7e5', 'alice'), round.id)
    await pipeline.processSubmission(propose('g8f6', 'alice'), round.id)
    expect(await tally(round.id)).toEqual({ e7e5: 0, g8f6: 1 })
    expect(await prisma.vote.count({ where: { roundId: round.id, viewerId: 'alice' } })).toBe(1)
  })

  it('keeps the first vote when the session does not allow vote changes', async () => {
    const { round } = await openRound({ allowVoteChanges: false })
    await pipeline.processSubmission(propose('e7e5', 'alice'), round.id)
    expect(await pipeline.processSubmission(propose('g8f6', 'alice'), round.id)).toMatchObject({ result: 'ACCEPTED', voted: false })
    expect(await tally(round.id)).toEqual({ e7e5: 1, g8f6: 0 })
  })

  it('does not create votes in other modes', async () => {
    const { round } = await openRound({}, 'BATTLE_ROYALE')
    expect(await pipeline.processSubmission(propose('e7e5', 'alice'), round.id)).toMatchObject({ result: 'ACCEPTED', voted: false })
    expect(await prisma.vote.count({ where: { roundId: round.id } })).toBe(0)
  })
})

describe('casting votes', () => {
  async function roundWithCandidates() {
    const r = await openRound()
    await pipeline.processSubmission(propose('e7e5', 'alice'), r.round.id) // #1
    await pipeline.processSubmission(propose('g8f6', 'bob'), r.round.id) // #2
    await pipeline.processSubmission(propose('c7c5', 'carol'), r.round.id) // #3
    return r.round
  }

  it('lets a viewer who proposed nothing vote, by number or by move', async () => {
    const round = await roundWithCandidates()
    expect(await voting.castVote(vote(byIndex(2), 'dan'), round.id)).toMatchObject({ result: 'VOTED', canonicalUci: 'g8f6' })
    expect(await voting.castVote(vote(byMove('c7c5'), 'erin'), round.id)).toMatchObject({ result: 'VOTED', canonicalUci: 'c7c5' })
    expect(await tally(round.id)).toEqual({ e7e5: 1, g8f6: 2, c7c5: 2 })
  })

  it('a viewer can change their vote, and the old candidate loses it', async () => {
    const round = await roundWithCandidates()
    expect(await voting.castVote(vote(byIndex(3), 'alice'), round.id)).toMatchObject({ result: 'CHANGED', canonicalUci: 'c7c5', previousUci: 'e7e5' })
    expect(await tally(round.id)).toEqual({ e7e5: 0, g8f6: 1, c7c5: 2 })
    expect(await voting.castVote(vote(byMove('e7e5'), 'alice'), round.id)).toMatchObject({ result: 'CHANGED', previousUci: 'c7c5' })
    expect(await tally(round.id)).toEqual({ e7e5: 1, g8f6: 1, c7c5: 1 })
    expect(await prisma.vote.count({ where: { roundId: round.id, viewerId: 'alice' } })).toBe(1)
  })

  it('voting for what you already back changes nothing', async () => {
    const round = await roundWithCandidates()
    expect(await voting.castVote(vote(byIndex(1), 'alice'), round.id)).toMatchObject({ result: 'UNCHANGED' })
    expect(await voting.castVote(vote(byMove('e7e5'), 'alice'), round.id)).toMatchObject({ result: 'UNCHANGED' })
    expect(await tally(round.id)).toEqual({ e7e5: 1, g8f6: 1, c7c5: 1 })
  })

  it('counts a vote for a move once however many viewers proposed it', async () => {
    const round = await roundWithCandidates()
    await pipeline.processSubmission(propose('e7e5', 'frank'), round.id) // second proposer of #1
    expect(await voting.castVote(vote(byIndex(1), 'gina'), round.id)).toMatchObject({ result: 'VOTED', canonicalUci: 'e7e5' })
    expect(await tally(round.id)).toEqual({ e7e5: 3, g8f6: 1, c7c5: 1 })
    // …and moving away from a row someone else proposed still moves the vote off that move
    await voting.castVote(vote(byIndex(2), 'frank'), round.id)
    expect((await tally(round.id)).e7e5).toBe(2)
  })

  it('refuses a change when vote changes are turned off, but still allows a first vote', async () => {
    const r = await openRound({ allowVoteChanges: false })
    await pipeline.processSubmission(propose('e7e5', 'alice'), r.round.id)
    await pipeline.processSubmission(propose('g8f6', 'bob'), r.round.id)
    expect(await voting.castVote(vote(byIndex(2), 'alice'), r.round.id)).toMatchObject({ result: 'VOTE_LOCKED' })
    expect(await voting.castVote(vote(byIndex(2), 'newcomer'), r.round.id)).toMatchObject({ result: 'VOTED' })
    expect(await tally(r.round.id)).toEqual({ e7e5: 1, g8f6: 2 })
  })

  it('rejects numbers and moves that are not candidates', async () => {
    const round = await roundWithCandidates()
    for (const target of [byIndex(4), byIndex(99), byMove('d7d5')]) {
      expect(await voting.castVote(vote(target, 'dan'), round.id)).toMatchObject({ result: 'NO_SUCH_CANDIDATE' })
    }
    expect(await prisma.vote.count({ where: { roundId: round.id, viewerId: 'dan' } })).toBe(0)
  })

  it('rejects a repeated message, an old message, and votes after the round closed', async () => {
    const round = await roundWithCandidates()
    const v = vote(byIndex(2), 'dan')
    expect((await voting.castVote(v, round.id)).result).toBe('VOTED')
    expect(await voting.castVote(v, round.id)).toMatchObject({ result: 'DUPLICATE' })
    expect(await voting.castVote(vote(byIndex(1), 'erin', { publishedAt: new Date(round.opensAt.getTime() - 5000) }), round.id)).toMatchObject({ result: 'STALE' })
    await manager.closeRound(round.id)
    expect(await voting.castVote(vote(byIndex(1), 'frank'), round.id)).toMatchObject({ result: 'ROUND_CLOSED' })
    expect(await tally(round.id)).toEqual({ e7e5: 1, g8f6: 2, c7c5: 1 }) // frozen
  })

  it('rejects votes when the game has moved on under the round', async () => {
    const r = await openRound()
    await pipeline.processSubmission(propose('e7e5', 'alice'), r.round.id)
    await prisma.game.update({ where: { id: r.game.id }, data: { currentFen: applyMove(applyMove(AFTER_E4, 'e7e5'), 'g1f3') } })
    expect(await voting.castVote(vote(byIndex(1), 'bob'), r.round.id)).toMatchObject({ result: 'STALE' })
  })

  it('does not accept votes in a mode that has none', async () => {
    const r = await openRound({}, 'BATTLE_ROYALE')
    await pipeline.processSubmission(propose('e7e5', 'alice'), r.round.id)
    expect(await voting.castVote(vote(byIndex(1), 'bob'), r.round.id)).toMatchObject({ result: 'NOT_VOTING' })
  })

  it('keeps an audit record of each vote message', async () => {
    const round = await roundWithCandidates()
    const v = vote(byIndex(2), 'dan')
    await voting.castVote(v, round.id)
    expect(await prisma.chatEvent.findUnique({ where: { platformMessageId: v.messageId } })).toMatchObject({ parsedType: 'VOTE', viewerPlatformId: 'dan', roundId: round.id })
  })
})

describe('one vote per viewer, under concurrency', () => {
  it('a viewer voting for every candidate at once ends with exactly one vote', async () => {
    const r = await openRound()
    for (const [uci, who] of [['e7e5', 'a'], ['g8f6', 'b'], ['c7c5', 'c'], ['d7d5', 'd']]) await pipeline.processSubmission(propose(uci, who), r.round.id)
    await Promise.all(Array.from({ length: 24 }, (_, i) => new VoteService(prisma).castVote(vote(byIndex((i % 4) + 1), 'flip-flopper'), r.round.id)))
    expect(await prisma.vote.count({ where: { roundId: r.round.id, viewerId: 'flip-flopper' } })).toBe(1)
    const total = Object.values(await tally(r.round.id)).reduce((a, b) => a + b, 0)
    expect(total).toBe(5) // a, b, c, d and the flip-flopper, one each
  })

  it('proposals and votes interleaved never leave a viewer with two votes', async () => {
    const r = await openRound({ maxMovesPerViewer: 5 })
    await pipeline.processSubmission(propose('e7e5', 'seed'), r.round.id)
    const jobs: Promise<unknown>[] = []
    for (const [i, uci] of ['g8f6', 'c7c5', 'd7d5', 'a7a6', 'b7b6'].entries()) {
      jobs.push(new CandidatePipeline(prisma).processSubmission(propose(uci, 'busy'), r.round.id))
      jobs.push(new VoteService(prisma).castVote(vote(byIndex(1), 'busy'), r.round.id))
      void i
    }
    await Promise.all(jobs)
    expect(await prisma.vote.count({ where: { roundId: r.round.id, viewerId: 'busy' } })).toBe(1)
  })
})

describe('Democracy decides from the votes', () => {
  it('the move with the most votes is selected, even if it was proposed later', async () => {
    const { round } = await openRound()
    await pipeline.processSubmission(propose('e7e5', 'alice'), round.id) // first, 1 vote
    await pipeline.processSubmission(propose('g8f6', 'bob'), round.id)
    await voting.castVote(vote(byIndex(2), 'carol'), round.id)
    await voting.castVote(vote(byMove('g8f6'), 'dan'), round.id)
    await manager.closeRound(round.id)

    const result = await manager.selectMove(round.id, createDemocracyStrategy({ tieBreak: 'DETERMINISTIC' }))
    expect(result).toMatchObject({ outcome: 'SELECTED', uci: 'g8f6' })
    const stored = await manager.getRound(round.id)
    expect(stored.resultJson).toMatchObject({ reason: expect.stringContaining('most votes (3 of 4 votes)') })
  })

  it('a vote change that overturns the lead changes the winner', async () => {
    const { round } = await openRound()
    await pipeline.processSubmission(propose('e7e5', 'alice'), round.id)
    await pipeline.processSubmission(propose('e7e5', 'bob'), round.id)
    await pipeline.processSubmission(propose('g8f6', 'carol'), round.id)
    await voting.castVote(vote(byIndex(2), 'alice'), round.id)
    await voting.castVote(vote(byIndex(2), 'bob'), round.id)
    await manager.closeRound(round.id)
    expect(await manager.selectMove(round.id, createDemocracyStrategy())).toMatchObject({ uci: 'g8f6' })
  })

  it('a tie goes to the tie-break rule', async () => {
    const { round } = await openRound()
    await pipeline.processSubmission(propose('e7e5', 'alice'), round.id)
    await pipeline.processSubmission(propose('g8f6', 'bob'), round.id)
    await manager.closeRound(round.id)
    expect(await manager.selectMove(round.id, createDemocracyStrategy({ tieBreak: 'RANDOM', random: () => 0.9 }))).toMatchObject({ uci: 'g8f6' })
  })
})
