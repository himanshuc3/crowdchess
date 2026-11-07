import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { PrismaClient } from '@crowdchess/database'
import { applyMove } from '@crowdchess/chess'
import { createBattleRoyaleStrategy, createDemocracyStrategy } from '@crowdchess/modes'
import { CandidatePipeline, GameManager, ScoreService, START_FEN, type ParsedSubmission } from '../index.js'
import { TEST_DATABASE_URL } from './test-db.js'

const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL })
const manager = new GameManager(prisma)
const AFTER_E4 = applyMove(START_FEN, 'e2e4')
let userId: string
let pipeline: CandidatePipeline
let scores: ScoreService
let seq = 0

beforeAll(async () => {
  await prisma.$connect()
  userId = (await prisma.user.create({ data: { displayName: 'ScoringStreamer' } })).id
})
afterAll(async () => {
  await prisma.$disconnect()
})
beforeEach(() => {
  pipeline = new CandidatePipeline(prisma)
  scores = new ScoreService(prisma)
})

const sub = (uci: string, viewerId: string, name = viewerId): ParsedSubmission => ({
  ok: true, messageId: `s-${++seq}`, viewerId, viewerDisplayName: name, publishedAt: new Date(Date.now() + 1000), rawText: uci, canonicalUci: uci, san: uci, notation: 'uci', usedPrefix: false,
})

async function newSession(mode = 'BATTLE_ROYALE') {
  const session = await prisma.session.create({ data: { streamerUserId: userId, mode, status: 'AUDIENCE_TURN' } })
  const game = await manager.createGame({ sessionId: session.id, platformGameId: 'x', fen: AFTER_E4 })
  return { session, game }
}

/** Plays one round: viewers propose, the round closes, the strategy picks, Lichess confirms. */
async function playRound(gameId: string, proposals: [viewer: string, uci: string, name?: string][], fen = AFTER_E4, mode: 'BATTLE_ROYALE' | 'DEMOCRACY' = 'BATTLE_ROYALE') {
  const { round } = await manager.openRound(gameId, { mode })
  for (const [viewer, uci, name] of proposals) await pipeline.processSubmission(sub(uci, viewer, name), round.id)
  await manager.closeRound(round.id)
  const strategy = mode === 'BATTLE_ROYALE' ? createBattleRoyaleStrategy({ tieBreak: 'DETERMINISTIC' }) : createDemocracyStrategy({ tieBreak: 'DETERMINISTIC' })
  const picked = await manager.selectMove(round.id, strategy)
  if (picked.outcome !== 'SELECTED') throw new Error(`no move: ${picked.outcome}`)
  await manager.syncPosition(gameId, applyMove(fen, picked.uci))
  return { round, uci: picked.uci }
}

/** Prepares the next bot turn: the streamer replies, so it is Black to move again. */
async function nextTurn(gameId: string, streamerMove: string) {
  const game = await manager.getGame(gameId)
  await manager.syncPosition(gameId, applyMove(game.currentFen, streamerMove))
  return (await manager.getGame(gameId)).currentFen
}

describe('awarding a round', () => {
  it('gives every viewer who proposed the played move 10 points, and nobody else', async () => {
    const { session, game } = await newSession()
    const { round, uci } = await playRound(game.id, [['alice', 'g8f6', 'Alice'], ['bob', 'g8f6', 'Bob'], ['carol', 'g8f6', 'Carol'], ['dan', 'e7e5', 'Dan'], ['erin', 'c7c5', 'Erin']])
    expect(uci).toBe('g8f6')

    const result = await scores.awardRound(round.id)
    expect(result?.awards.map((a) => [a.viewerId, a.displayName, a.points])).toEqual([['alice', 'Alice', 10], ['bob', 'Bob', 10], ['carol', 'Carol', 10]])
    const rows = await prisma.score.findMany({ where: { sessionId: session.id }, orderBy: { viewerId: 'asc' } })
    expect(rows.map((r) => [r.viewerId, r.points])).toEqual([['alice', 10], ['bob', 10], ['carol', 10]])
    expect(result?.leaderboard.map((e) => [e.viewerDisplayName, e.points, e.rank])).toEqual([['Alice', 10, 1], ['Bob', 10, 1], ['Carol', 10, 1]])
  })

  it('pays a round only once: repeating or racing the award changes nothing', async () => {
    const { session, game } = await newSession()
    const { round } = await playRound(game.id, [['alice', 'g8f6'], ['bob', 'g8f6']])
    const results = await Promise.all(Array.from({ length: 8 }, () => new ScoreService(prisma).awardRound(round.id)))
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await scores.awardRound(round.id)).toBeNull()
    const rows = await prisma.score.findMany({ where: { sessionId: session.id } })
    expect(rows.map((r) => r.points)).toEqual([10, 10])
    expect((await manager.getRound(round.id)).resultJson).toMatchObject({ scored: true, awarded: [{ viewerId: 'alice', points: 10 }, { viewerId: 'bob', points: 10 }] })
  })

  it('keeps the details that selection stored on the round', async () => {
    const { game } = await newSession()
    const { round } = await playRound(game.id, [['alice', 'g8f6']])
    await scores.awardRound(round.id)
    expect((await manager.getRound(round.id)).resultJson).toMatchObject({ scored: true, fenBefore: AFTER_E4, reason: expect.any(String) })
  })

  it('scores a viewer once however they proposed the move (one live proposal per viewer)', async () => {
    const { game } = await newSession()
    const { round } = await playRound(game.id, [['alice', 'g8f6'], ['alice', 'g8f6'], ['alice', 'g8f6'], ['bob', 'e7e5']])
    const result = await scores.awardRound(round.id)
    expect(result?.awards.map((a) => a.viewerId)).toEqual(['alice'])
    expect(result?.leaderboard[0].points).toBe(10)
  })

  it('does not score a viewer who moved away from the winning move before the round closed', async () => {
    const { game } = await newSession()
    const { round } = await playRound(game.id, [['alice', 'g8f6'], ['bob', 'g8f6'], ['carol', 'g8f6'], ['bob', 'e7e5']]) // bob switches
    const result = await scores.awardRound(round.id)
    expect(result?.awards.map((a) => a.viewerId)).toEqual(['alice', 'carol'])
  })

  it('scores a viewer who switched to the winning move and counts only their final proposal', async () => {
    const { game } = await newSession()
    const { round } = await playRound(game.id, [['alice', 'e7e5'], ['alice', 'g8f6'], ['bob', 'g8f6']])
    expect((await scores.awardRound(round.id))?.awards.map((a) => a.viewerId)).toEqual(['alice', 'bob'])
  })

  it('scores nobody when the played move was CrowdChess’s own fallback, and does not try again', async () => {
    const { session, game } = await newSession()
    const { round } = await manager.openRound(game.id, { mode: 'BATTLE_ROYALE' })
    await prisma.moveCandidate.create({ data: { roundId: round.id, viewerId: 'bot:fallback', canonicalUci: 'e7e5', san: 'e5' } })
    await manager.closeRound(round.id)
    await manager.selectMove(round.id, createBattleRoyaleStrategy())
    await manager.syncPosition(game.id, applyMove(AFTER_E4, 'e7e5'))

    const result = await scores.awardRound(round.id)
    expect(result).toMatchObject({ awards: [], leaderboard: [] })
    expect(await prisma.score.count({ where: { sessionId: session.id } })).toBe(0)
    expect(await scores.awardRound(round.id)).toBeNull()
  })

  it('does nothing for a round that is not confirmed yet, so it can still be scored later', async () => {
    const { game } = await newSession()
    const { round } = await manager.openRound(game.id, { mode: 'BATTLE_ROYALE' })
    await pipeline.processSubmission(sub('g8f6', 'alice'), round.id)
    await manager.closeRound(round.id)
    await manager.selectMove(round.id, createBattleRoyaleStrategy()) // SUBMITTING
    expect(await scores.awardRound(round.id)).toBeNull()
    await manager.syncPosition(game.id, applyMove(AFTER_E4, 'g8f6')) // Lichess confirms
    expect((await scores.awardRound(round.id))?.awards).toHaveLength(1)
  })

  it('does nothing for a skipped round (the streamer moved) or an unknown one', async () => {
    const { game } = await newSession()
    const { round } = await manager.openRound(game.id, { mode: 'BATTLE_ROYALE' })
    await pipeline.processSubmission(sub('g8f6', 'alice'), round.id)
    await manager.skipRound(round.id, 'streamer moved')
    expect(await scores.awardRound(round.id)).toBeNull()
    expect(await scores.awardRound('00000000-0000-4000-8000-000000000000')).toBeNull()
  })

  it('does not score a Democracy round', async () => {
    const { session, game } = await newSession('DEMOCRACY')
    const { round } = await playRound(game.id, [['alice', 'g8f6']], AFTER_E4, 'DEMOCRACY')
    expect(await scores.awardRound(round.id)).toBeNull()
    expect(await prisma.score.count({ where: { sessionId: session.id } })).toBe(0)
  })
})

describe('the leaderboard across rounds', () => {
  it('adds up over several rounds, re-ranks as viewers overtake each other, and keeps names current', async () => {
    const { session, game } = await newSession()

    // round 1: alice, bob
    let fen = AFTER_E4
    const r1 = await playRound(game.id, [['alice', 'g8f6', 'Alice'], ['bob', 'g8f6', 'Bob'], ['carol', 'e7e5', 'Carol']], fen)
    expect((await scores.awardRound(r1.round.id))?.leaderboard.map((e) => [e.viewerDisplayName, e.points, e.rank])).toEqual([['Alice', 10, 1], ['Bob', 10, 1]])

    // round 2: alice again, plus carol
    fen = await nextTurn(game.id, 'g1f3')
    const r2 = await playRound(game.id, [['alice', 'b8c6', 'Alice'], ['carol', 'b8c6', 'Carol'], ['bob', 'd7d6', 'Bob']], fen)
    expect((await scores.awardRound(r2.round.id))?.leaderboard.map((e) => [e.viewerDisplayName, e.points, e.rank])).toEqual([['Alice', 20, 1], ['Bob', 10, 2], ['Carol', 10, 2]])

    // round 3: carol alone, and she has changed her display name
    fen = await nextTurn(game.id, 'f1b5')
    const r3 = await playRound(game.id, [['carol', 'a7a6', 'Carol the Great']], fen)
    const board = (await scores.awardRound(r3.round.id))?.leaderboard
    expect(board?.map((e) => [e.viewerDisplayName, e.points, e.rank])).toEqual([['Alice', 20, 1], ['Carol the Great', 20, 1], ['Bob', 10, 3]])
    expect(await prisma.score.count({ where: { sessionId: session.id } })).toBe(3)
  })

  it('totals match the number of rounds each viewer backed', async () => {
    const { session, game } = await newSession()
    let fen = AFTER_E4
    const moves = [['g8f6', 'g1f3'], ['b8c6', 'f1b5'], ['a7a6', 'b5a4']]
    const wins: Record<string, number> = { alice: 0, bob: 0 }
    for (const [i, [bot, streamer]] of moves.entries()) {
      const both = i !== 1 // bob joins alice in rounds 1 and 3 only
      const proposals: [string, string][] = [['alice', bot], ...(both ? ([['bob', bot]] as [string, string][]) : [])]
      const r = await playRound(game.id, proposals, fen)
      await scores.awardRound(r.round.id)
      wins.alice++
      if (both) wins.bob++
      fen = await nextTurn(game.id, streamer)
    }
    const rows = Object.fromEntries((await prisma.score.findMany({ where: { sessionId: session.id } })).map((r) => [r.viewerId, r.points]))
    expect(rows).toEqual({ alice: wins.alice * 10, bob: wins.bob * 10 })
    expect(rows).toEqual({ alice: 30, bob: 20 })
  })

  it('is per session: another session’s board is separate', async () => {
    const a = await newSession()
    const b = await newSession()
    const ra = await playRound(a.game.id, [['alice', 'g8f6']])
    const rb = await playRound(b.game.id, [['alice', 'e7e5'], ['zed', 'e7e5']])
    await scores.awardRound(ra.round.id)
    await scores.awardRound(rb.round.id)
    expect((await scores.leaderboard(a.session.id)).map((e) => [e.viewerId, e.points])).toEqual([['alice', 10]])
    expect((await scores.leaderboard(b.session.id)).map((e) => [e.viewerId, e.points])).toEqual([['alice', 10], ['zed', 10]])
  })

  it('shows only the top places when asked, and nothing for a session without scores', async () => {
    const { session, game } = await newSession()
    const viewers = Array.from({ length: 14 }, (_, i): [string, string] => [`v${String(i).padStart(2, '0')}`, 'g8f6'])
    const r = await playRound(game.id, viewers)
    await scores.awardRound(r.round.id)
    expect(await scores.leaderboard(session.id)).toHaveLength(10) // the default size
    expect(await scores.leaderboard(session.id, 3)).toHaveLength(3)
    expect((await scores.leaderboard(session.id, 50)).length).toBe(14)
    expect(await scores.leaderboard((await newSession()).session.id)).toEqual([])
  })

  it('deleting the session removes its scores', async () => {
    const { session, game } = await newSession()
    const r = await playRound(game.id, [['alice', 'g8f6']])
    await scores.awardRound(r.round.id)
    await prisma.session.delete({ where: { id: session.id } })
    expect(await prisma.score.count({ where: { sessionId: session.id } })).toBe(0)
  })
})
