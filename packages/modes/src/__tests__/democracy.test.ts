import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import { createDemocracyStrategy, createStrategy, type StrategyCandidate } from '../index.js'

let n = 0
const cand = (uci: string, voteCount: number, submissionCount = 1): StrategyCandidate => ({
  candidateId: `c${++n}`,
  canonicalUci: uci,
  san: uci,
  voteCount,
  submissionCount,
})
const ctx = (candidates: StrategyCandidate[]) => ({ roundId: 'r', fen: 'x', ply: 1, candidates })
const pick = (candidates: StrategyCandidate[], options = {}) => {
  const result = createDemocracyStrategy(options).select(ctx(candidates))
  if (!(result instanceof Object) || !('selected' in result)) throw new Error('async result')
  return result
}

describe('Democracy: the most votes wins', () => {
  it('picks the candidate with the highest tally, whatever the order', () => {
    const r = pick([cand('e7e5', 2), cand('g8f6', 5), cand('c7c5', 1)])
    expect(r).toMatchObject({ selected: true, canonicalUci: 'g8f6' })
    expect(r.reason).toContain('5 of 8 votes')
  })

  it('a single candidate wins, even with no votes', () => {
    expect(pick([cand('e7e5', 0)])).toMatchObject({ selected: true, canonicalUci: 'e7e5' })
  })

  it('selects nothing when there are no candidates', () => {
    expect(pick([])).toMatchObject({ selected: false })
  })

  it('the votes decide, not how many viewers proposed the move or when', () => {
    const r = pick([cand('e7e5', 1, 9), cand('g8f6', 2, 1)])
    expect(r).toMatchObject({ canonicalUci: 'g8f6' })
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
      expect(r.reason).toMatch(/tied at 3 votes between 3 moves; chosen at random/)
    }
  })

  it('RANDOM, over many draws, gives every tied leader a turn and never a trailing candidate', () => {
    const cs = [cand('a', 2), cand('b', 2), cand('c', 0)]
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

  it('DETERMINISTIC prefers the move more viewers proposed', () => {
    const r = pick([cand('a', 2, 1), cand('b', 2, 4), cand('c', 2, 2)], { tieBreak: 'DETERMINISTIC' })
    expect(r).toMatchObject({ canonicalUci: 'b' })
    expect(r.reason).toContain('most viewers proposed it')
  })

  it('DETERMINISTIC falls back to the move proposed first', () => {
    const r = pick([cand('first', 2, 3), cand('second', 2, 3), cand('low', 1, 9)], { tieBreak: 'DETERMINISTIC' })
    expect(r).toMatchObject({ canonicalUci: 'first' })
    expect(r.reason).toContain('proposed first')
  })

  it('DETERMINISTIC gives the same answer every time and never uses the random source', () => {
    const cs = [cand('a', 2), cand('b', 2)]
    for (let i = 0; i < 20; i++) {
      expect(pick(cs, { tieBreak: 'DETERMINISTIC', random: () => { throw new Error('should not be called') } })).toMatchObject({ canonicalUci: 'a' })
    }
  })

  it('with nobody having voted, every candidate is a tie and the tie-break decides', () => {
    const cs = [cand('a', 0, 1), cand('b', 0, 3)]
    const det = pick(cs, { tieBreak: 'DETERMINISTIC' })
    expect(det).toMatchObject({ canonicalUci: 'b' })
    expect(det.reason).toContain('no votes cast')
    expect(pick(cs, { tieBreak: 'RANDOM', random: () => 0 })).toMatchObject({ canonicalUci: 'a' })
  })

  it('defaults to a random tie-break', () => {
    expect(createDemocracyStrategy().select(ctx([cand('a', 1), cand('b', 1)]))).toMatchObject({ selected: true })
  })
})

describe('Democracy: properties', () => {
  const candidates = fc
    .array(fc.record({ votes: fc.integer({ min: 0, max: 20 }), subs: fc.integer({ min: 1, max: 10 }) }), { minLength: 1, maxLength: 12 })
    .map((rows) => rows.map((r, i) => cand(`m${i}`, r.votes, r.subs)))

  it('always selects one of the candidates, with the highest vote count', () => {
    fc.assert(
      fc.property(candidates, fc.constantFrom('RANDOM', 'DETERMINISTIC' as const), fc.double({ min: 0, max: 1, noNaN: true }), (cs, tieBreak, draw) => {
        const r = pick(cs, { tieBreak, random: () => Math.min(draw, 0.999999) })
        expect(r.selected).toBe(true)
        if (!r.selected) return
        const chosen = cs.find((c) => c.candidateId === r.candidateId)!
        expect(chosen.canonicalUci).toBe(r.canonicalUci)
        expect(chosen.voteCount).toBe(Math.max(...cs.map((c) => c.voteCount)))
      }),
      { numRuns: 500 },
    )
  })

  it('a unique leader wins whatever the tie-break or the random draw', () => {
    fc.assert(
      fc.property(candidates, fc.constantFrom('RANDOM', 'DETERMINISTIC' as const), fc.double({ min: 0, max: 0.999, noNaN: true }), (cs, tieBreak, draw) => {
        const top = Math.max(...cs.map((c) => c.voteCount))
        const leaders = cs.filter((c) => c.voteCount === top)
        fc.pre(leaders.length === 1)
        expect(pick(cs, { tieBreak, random: () => draw })).toMatchObject({ canonicalUci: leaders[0].canonicalUci })
      }),
      { numRuns: 300 },
    )
  })
})

describe('createStrategy', () => {
  it('returns Democracy for DEMOCRACY and nothing yet for the other modes', () => {
    expect(createStrategy('DEMOCRACY', { tieBreak: 'DETERMINISTIC' })?.mode).toBe('DEMOCRACY')
    expect(createStrategy('BATTLE_ROYALE', { tieBreak: 'RANDOM' })).toBeNull()
    expect(createStrategy('CHAOS', { tieBreak: 'RANDOM' })).toBeNull()
  })

  it('passes the tie-break setting through', () => {
    const s = createStrategy('DEMOCRACY', { tieBreak: 'DETERMINISTIC' }, () => { throw new Error('unused') })!
    expect(s.select(ctx([cand('a', 1), cand('b', 1)]))).toMatchObject({ canonicalUci: 'a' })
  })
})
