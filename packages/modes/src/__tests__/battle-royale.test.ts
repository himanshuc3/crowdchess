import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { createBattleRoyaleStrategy, createStrategy, POINTS_PER_WIN, rankScores, scoreRound, type StrategyCandidate } from '../index.js'

let n = 0
const cand = (uci: string, viewers: number): StrategyCandidate => ({ candidateId: `c${++n}`, canonicalUci: uci, san: uci, submissionCount: viewers })
const ctx = (candidates: StrategyCandidate[]) => ({ roundId: 'r', fen: 'x', ply: 1, candidates })

describe('Battle Royale move selection', () => {
  it('is a Battle Royale strategy that picks the move most viewers proposed', () => {
    const s = createBattleRoyaleStrategy()
    expect(s.mode).toBe('BATTLE_ROYALE')
    expect(s.select(ctx([cand('e7e5', 1), cand('g8f6', 3), cand('c7c5', 2)]))).toMatchObject({ selected: true, canonicalUci: 'g8f6' })
  })

  it('settles a tie by the session’s tie-break', () => {
    const cs = [cand('a', 2), cand('b', 2)]
    expect(createBattleRoyaleStrategy({ tieBreak: 'DETERMINISTIC' }).select(ctx(cs))).toMatchObject({ canonicalUci: 'a' })
    expect(createBattleRoyaleStrategy({ tieBreak: 'RANDOM', random: () => 0.99 }).select(ctx(cs))).toMatchObject({ canonicalUci: 'b' })
  })

  it('selects nothing when there are no candidates', () => {
    expect(createBattleRoyaleStrategy().select(ctx([]))).toMatchObject({ selected: false })
  })

  it('is what createStrategy returns for the mode', () => {
    expect(createStrategy('BATTLE_ROYALE', { tieBreak: 'DETERMINISTIC' })?.mode).toBe('BATTLE_ROYALE')
  })
})

describe('scoreRound', () => {
  const b = (viewerId: string, displayName = viewerId) => ({ viewerId, displayName })

  it('gives each viewer who proposed the played move 10 points', () => {
    expect(POINTS_PER_WIN).toBe(10)
    expect(scoreRound([b('a', 'Alice'), b('b', 'Bob')])).toEqual([
      { viewerId: 'a', displayName: 'Alice', points: 10 },
      { viewerId: 'b', displayName: 'Bob', points: 10 },
    ])
  })

  it('scores a viewer once, however many times they appear', () => {
    const awards = scoreRound([b('a'), b('a'), b('a'), b('b')])
    expect(awards.map((x) => [x.viewerId, x.points])).toEqual([['a', 10], ['b', 10]])
  })

  it('scores nobody when nobody proposed the move', () => {
    expect(scoreRound([])).toEqual([])
  })

  it('never scores CrowdChess’s own fallback moves', () => {
    expect(scoreRound([b('bot:fallback'), b('a')]).map((x) => x.viewerId)).toEqual(['a'])
    expect(scoreRound([b('bot:fallback')])).toEqual([])
  })

  it('property: one award per distinct viewer, all worth 10, in the order first seen', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom('a', 'b', 'c', 'd', 'bot:x'), { maxLength: 30 }), (ids) => {
        const awards = scoreRound(ids.map((id) => b(id)))
        const distinct = [...new Set(ids.filter((i) => !i.startsWith('bot:')))]
        expect(awards.map((x) => x.viewerId)).toEqual(distinct)
        expect(awards.every((x) => x.points === 10)).toBe(true)
      }),
    )
  })
})

describe('rankScores', () => {
  const row = (viewerId: string, points: number, viewerDisplayName = viewerId) => ({ viewerId, viewerDisplayName, points })

  it('orders from highest to lowest and numbers from 1', () => {
    expect(rankScores([row('a', 10), row('b', 30), row('c', 20)]).map((r) => [r.viewerId, r.rank])).toEqual([['b', 1], ['c', 2], ['a', 3]])
  })

  it('gives equal points the same rank and skips the next (1, 2, 2, 4)', () => {
    const ranked = rankScores([row('a', 30), row('b', 20), row('c', 20), row('d', 10)])
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 2, 4])
  })

  it('keeps the order of equal scores stable (by name, then id)', () => {
    const a = rankScores([row('2', 10, 'Zed'), row('1', 10, 'Amy'), row('3', 10, 'Amy')]).map((r) => r.viewerId)
    const b = rankScores([row('3', 10, 'Amy'), row('1', 10, 'Amy'), row('2', 10, 'Zed')]).map((r) => r.viewerId)
    expect(a).toEqual(['1', '3', '2'])
    expect(b).toEqual(a)
  })

  it('limits the list without changing the ranks', () => {
    const ranked = rankScores([row('a', 30), row('b', 20), row('c', 20), row('d', 10)], 3)
    expect(ranked.map((r) => [r.viewerId, r.rank])).toEqual([['a', 1], ['b', 2], ['c', 2]])
  })

  it('handles no scores', () => {
    expect(rankScores([])).toEqual([])
  })

  it('does not change what it was given', () => {
    const rows = [row('a', 1), row('b', 2)]
    rankScores(rows)
    expect(rows.map((r) => r.viewerId)).toEqual(['a', 'b'])
  })

  it('property: ranks never go down along the list, and a higher score never ranks lower', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 5 }).map((p) => p * 10), { maxLength: 20 }), (points) => {
        const ranked = rankScores(points.map((p, i) => row(`v${i}`, p)))
        for (let i = 1; i < ranked.length; i++) {
          expect(ranked[i].rank).toBeGreaterThanOrEqual(ranked[i - 1].rank)
          expect(ranked[i].points).toBeLessThanOrEqual(ranked[i - 1].points)
          if (ranked[i].points === ranked[i - 1].points) expect(ranked[i].rank).toBe(ranked[i - 1].rank)
        }
      }),
    )
  })
})
