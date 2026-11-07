import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import { createDemocracyStrategy, createStrategy, type StrategyCandidate } from '../index.js'

let n = 0
/** A candidate move proposed by `viewers` viewers. */
const cand = (uci: string, viewers: number): StrategyCandidate => ({
  candidateId: `c${++n}`,
  canonicalUci: uci,
  san: uci,
  submissionCount: viewers,
})
const ctx = (candidates: StrategyCandidate[]) => ({ roundId: 'r', fen: 'x', ply: 1, candidates })
const pick = (candidates: StrategyCandidate[], options = {}) => {
  const result = createDemocracyStrategy(options).select(ctx(candidates))
  if (!(result instanceof Object) || !('selected' in result)) throw new Error('async result')
  return result
}

describe('Democracy: the move most viewers proposed wins', () => {
  it('picks the move with the most proposers, whatever the order', () => {
    const r = pick([cand('e7e5', 2), cand('g8f6', 5), cand('c7c5', 1)])
    expect(r).toMatchObject({ selected: true, canonicalUci: 'g8f6' })
    expect(r.reason).toContain('5 of 8 viewers')
  })

  it('a move proposed first does not beat a move more viewers proposed', () => {
    expect(pick([cand('first', 1), cand('popular', 3)])).toMatchObject({ canonicalUci: 'popular' })
  })

  it('a single proposal wins', () => {
    expect(pick([cand('e7e5', 1)])).toMatchObject({ selected: true, canonicalUci: 'e7e5' })
    expect(pick([cand('e7e5', 1)]).reason).toContain('1 of 1 viewer)')
  })

  it('selects nothing when there are no candidates', () => {
    expect(pick([])).toMatchObject({ selected: false })
  })

  it('returns the id of the winning candidate', () => {
    const winner = cand('g8f6', 3)
    expect(pick([cand('e7e5', 1), winner])).toMatchObject({ candidateId: winner.candidateId })
  })
})

describe('Democracy: ties', () => {
  it('RANDOM chooses uniformly among the tied leaders only', () => {
    const cs = [cand('a', 3), cand('b', 3), cand('c', 3), cand('d', 1)]
    const draws: [number, string][] = [[0, 'a'], [0.34, 'b'], [0.67, 'c'], [0.999, 'c']]
    for (const [draw, expected] of draws) {
      const r = pick(cs, { tieBreak: 'RANDOM', random: () => draw })
      expect(r).toMatchObject({ canonicalUci: expected })
      expect(r.reason).toMatch(/tied at 3 viewers between 3 moves; chosen at random/)
    }
  })

  it('RANDOM, over many draws, gives every tied leader a turn and never a trailing move', () => {
    const cs = [cand('a', 2), cand('b', 2), cand('c', 1)]
    const seen = new Set<string>()
    const strategy = createDemocracyStrategy({ tieBreak: 'RANDOM' })
    for (let i = 0; i < 200; i++) {
      const r = strategy.select(ctx(cs))
      if ('selected' in r && r.selected) seen.add(r.canonicalUci)
    }
    expect([...seen].sort()).toEqual(['a', 'b'])
  })

  it('RANDOM tolerates a random source that returns exactly 1', () => {
    expect(pick([cand('a', 1), cand('b', 1)], { random: () => 1 })).toMatchObject({ selected: true, canonicalUci: 'b' })
  })

  it('DETERMINISTIC picks the tied move that was proposed first, every time, without using the random source', () => {
    const cs = [cand('first', 2), cand('second', 2), cand('low', 1)]
    for (let i = 0; i < 20; i++) {
      const r = pick(cs, { tieBreak: 'DETERMINISTIC', random: () => { throw new Error('should not be called') } })
      expect(r).toMatchObject({ canonicalUci: 'first' })
      expect(r.reason).toContain('proposed first')
    }
  })

  it('defaults to a random tie-break', () => {
    expect(createDemocracyStrategy().select(ctx([cand('a', 1), cand('b', 1)]))).toMatchObject({ selected: true })
  })
})

describe('Democracy: properties', () => {
  const candidates = fc
    .array(fc.integer({ min: 1, max: 20 }), { minLength: 1, maxLength: 12 })
    .map((counts) => counts.map((c, i) => cand(`m${i}`, c)))

  it('always selects a candidate with the greatest support', () => {
    fc.assert(
      fc.property(candidates, fc.constantFrom('RANDOM', 'DETERMINISTIC' as const), fc.double({ min: 0, max: 0.999, noNaN: true }), (cs, tieBreak, draw) => {
        const r = pick(cs, { tieBreak, random: () => draw })
        expect(r.selected).toBe(true)
        if (!r.selected) return
        const chosen = cs.find((c) => c.candidateId === r.candidateId)!
        expect(chosen.canonicalUci).toBe(r.canonicalUci)
        expect(chosen.submissionCount).toBe(Math.max(...cs.map((c) => c.submissionCount)))
      }),
      { numRuns: 500 },
    )
  })

  it('a unique leader wins whatever the tie-break or the random draw', () => {
    fc.assert(
      fc.property(candidates, fc.constantFrom('RANDOM', 'DETERMINISTIC' as const), fc.double({ min: 0, max: 0.999, noNaN: true }), (cs, tieBreak, draw) => {
        const top = Math.max(...cs.map((c) => c.submissionCount))
        const leaders = cs.filter((c) => c.submissionCount === top)
        fc.pre(leaders.length === 1)
        expect(pick(cs, { tieBreak, random: () => draw })).toMatchObject({ canonicalUci: leaders[0].canonicalUci })
      }),
      { numRuns: 300 },
    )
  })
})

describe('createStrategy', () => {
  it('returns Democracy for DEMOCRACY and Battle Royale for BATTLE_ROYALE; Chaos is not built yet', () => {
    expect(createStrategy('DEMOCRACY', { tieBreak: 'DETERMINISTIC' })?.mode).toBe('DEMOCRACY')
    expect(createStrategy('BATTLE_ROYALE', { tieBreak: 'RANDOM' })?.mode).toBe('BATTLE_ROYALE')
    expect(createStrategy('CHAOS', { tieBreak: 'RANDOM' })).toBeNull()
  })

  it('passes the tie-break setting through', () => {
    const s = createStrategy('DEMOCRACY', { tieBreak: 'DETERMINISTIC' }, () => { throw new Error('unused') })!
    expect(s.select(ctx([cand('a', 1), cand('b', 1)]))).toMatchObject({ canonicalUci: 'a' })
  })
})
