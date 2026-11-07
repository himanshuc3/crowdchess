import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { CHAOS_WEIGHT_CAP, chaosOdds, chaosWeight, createChaosStrategy, createStrategy, describeSelectionRule, type StrategyCandidate } from '../index.js'

let n = 0
const cand = (uci: string, viewers: number): StrategyCandidate => ({ candidateId: `c${++n}`, canonicalUci: uci, san: uci, submissionCount: viewers })
const ctx = (candidates: StrategyCandidate[]) => ({ roundId: 'r', fen: 'x', ply: 1, candidates })
const pick = (candidates: StrategyCandidate[], options = {}) => {
  const r = createChaosStrategy(options).select(ctx(candidates))
  if (!('selected' in r)) throw new Error('async')
  return r
}

describe('uniform Chaos', () => {
  const cs = [cand('a', 1), cand('b', 9), cand('c', 2), cand('d', 100)]

  it('splits the draw evenly across moves, whoever proposed them', () => {
    const draws: [number, string][] = [[0, 'a'], [0.24, 'a'], [0.26, 'b'], [0.49, 'b'], [0.51, 'c'], [0.74, 'c'], [0.76, 'd'], [0.999, 'd']]
    for (const [draw, expected] of draws) expect(pick(cs, { random: () => draw })).toMatchObject({ canonicalUci: expected })
  })

  it('is the default', () => {
    expect(pick(cs, { random: () => 0.26 })).toMatchObject({ canonicalUci: 'b' })
    expect(chaosOdds(cs, 'UNIFORM')).toEqual([0.25, 0.25, 0.25, 0.25])
  })

  it('over many draws every move is picked about equally often (the popular one gains nothing)', () => {
    const counts: Record<string, number> = { a: 0, b: 0, c: 0, d: 0 }
    const s = createChaosStrategy()
    for (let i = 0; i < 4000; i++) {
      const r = s.select(ctx(cs))
      if ('selected' in r && r.selected) counts[r.canonicalUci]++
    }
    for (const v of Object.values(counts)) expect(v).toBeGreaterThan(800) // expected 1000 each
    expect(counts.d).toBeLessThan(1300)
  })

  it('a single proposal is picked', () => {
    expect(pick([cand('a', 1)])).toMatchObject({ selected: true, canonicalUci: 'a' })
  })

  it('selects nothing when there are no candidates', () => {
    expect(pick([])).toMatchObject({ selected: false })
  })

  it('tolerates a random source that returns exactly 1 or 0', () => {
    expect(pick(cs, { random: () => 1 })).toMatchObject({ canonicalUci: 'd' })
    expect(pick(cs, { random: () => 0 })).toMatchObject({ canonicalUci: 'a' })
  })

  it('says how it chose', () => {
    const r = pick(cs, { random: () => 0 })
    expect(r.reason).toContain('picked at random from 4 moves')
    expect(r.reason).toContain('every move equally likely')
    expect(r.reason).toContain('25% chance')
  })
})

describe('weighted Chaos', () => {
  const cs = [cand('a', 1), cand('b', 2), cand('c', 3)] // weights 1, 2, 3 of 6

  it('gives each move a share equal to its backers', () => {
    expect(chaosOdds(cs, 'WEIGHTED').map((p) => Math.round(p * 600) / 100)).toEqual([1, 2, 3])
    const draws: [number, string][] = [[0, 'a'], [0.16, 'a'], [0.17, 'b'], [0.49, 'b'], [0.51, 'c'], [0.999, 'c']]
    for (const [draw, expected] of draws) expect(pick(cs, { weighting: 'WEIGHTED', random: () => draw })).toMatchObject({ canonicalUci: expected })
  })

  it('caps how much a crowd can count for: a hundred viewers weigh the same as three', () => {
    expect(CHAOS_WEIGHT_CAP).toBe(3)
    expect(chaosWeight({ submissionCount: 100 }, 'WEIGHTED')).toBe(3)
    expect(chaosWeight({ submissionCount: 3 }, 'WEIGHTED')).toBe(3)
    expect(chaosOdds([cand('a', 1), cand('b', 1000)], 'WEIGHTED')).toEqual([0.25, 0.75]) // not 1/1001 against 1000/1001
  })

  it('honours a different cap', () => {
    expect(chaosOdds([cand('a', 1), cand('b', 50)], 'WEIGHTED', 5)).toEqual([1 / 6, 5 / 6])
  })

  it('over many draws moves are picked in proportion to their (capped) weight', () => {
    const counts: Record<string, number> = { a: 0, b: 0, c: 0 }
    const s = createChaosStrategy({ weighting: 'WEIGHTED' })
    for (let i = 0; i < 6000; i++) {
      const r = s.select(ctx(cs))
      if ('selected' in r && r.selected) counts[r.canonicalUci]++
    }
    expect(counts.a).toBeGreaterThan(800) // expected 1000
    expect(counts.a).toBeLessThan(1200)
    expect(counts.c).toBeGreaterThan(2700) // expected 3000
    expect(counts.c).toBeLessThan(3300)
  })

  it('never gives a move zero weight, even with a zero count', () => {
    expect(chaosWeight({ submissionCount: 0 }, 'WEIGHTED')).toBe(1)
    expect(chaosOdds([cand('a', 0), cand('b', 0)], 'WEIGHTED')).toEqual([0.5, 0.5])
  })

  it('says it was weighted', () => {
    expect(pick(cs, { weighting: 'WEIGHTED', random: () => 0.99 }).reason).toContain('weighted by viewers (up to 3 each)')
  })
})

describe('Chaos: properties', () => {
  const candidates = fc.array(fc.integer({ min: 1, max: 500 }), { minLength: 1, maxLength: 25 }).map((counts) => counts.map((c, i) => cand(`m${i}`, c)))

  it('always picks one of the proposed moves, whatever the weighting or the draw', () => {
    fc.assert(
      fc.property(candidates, fc.constantFrom('UNIFORM', 'WEIGHTED' as const), fc.double({ min: 0, max: 1, noNaN: true }), (cs, weighting, draw) => {
        const r = pick(cs, { weighting, random: () => draw })
        expect(r.selected).toBe(true)
        if (!r.selected) return
        const chosen = cs.find((c) => c.candidateId === r.candidateId)
        expect(chosen).toBeDefined()
        expect(chosen!.canonicalUci).toBe(r.canonicalUci)
      }),
      { numRuns: 1000 },
    )
  })

  it('the odds always add up to one, and no weighted odds exceed the cap’s share', () => {
    fc.assert(
      fc.property(candidates, fc.constantFrom('UNIFORM', 'WEIGHTED' as const), (cs, weighting) => {
        const odds = chaosOdds(cs, weighting)
        expect(odds.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9)
        if (weighting === 'WEIGHTED') {
          const min = Math.min(...odds)
          expect(Math.max(...odds) / min).toBeLessThanOrEqual(CHAOS_WEIGHT_CAP + 1e-9) // spam can never make one move > 3x likelier than another
        }
      }),
    )
  })

  it('spam prevention: adding more viewers to a move beyond the cap never changes anyone’s odds', () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 50 }), fc.integer({ min: 51, max: 5000 }), (a, b) => {
        const odds = (viewers: number) => chaosOdds([cand('x', viewers), cand('y', 2)], 'WEIGHTED')
        expect(odds(a)).toEqual(odds(b))
      }),
    )
  })
})

describe('describeSelectionRule', () => {
  const settings = { chaosWeighting: 'UNIFORM', tieBreak: 'RANDOM' } as const
  it('names the rule for each mode, for the dashboard', () => {
    expect(describeSelectionRule('CHAOS', settings).label).toBe('Uniform random')
    expect(describeSelectionRule('CHAOS', { ...settings, chaosWeighting: 'WEIGHTED' }).label).toBe('Weighted random')
    expect(describeSelectionRule('CHAOS', { ...settings, chaosWeighting: 'WEIGHTED' }).detail).toContain('no move counts for more than 3 viewers')
    expect(describeSelectionRule('DEMOCRACY', settings)).toMatchObject({ label: 'Most viewers wins' })
    expect(describeSelectionRule('BATTLE_ROYALE', { ...settings, tieBreak: 'DETERMINISTIC' }).detail).toContain('proposed first')
  })

  it('is what createStrategy builds from the session settings', () => {
    const s = createStrategy('CHAOS', { tieBreak: 'RANDOM', chaosWeighting: 'WEIGHTED' }, () => 0.99)!
    expect(s.mode).toBe('CHAOS')
    expect(s.select(ctx([cand('a', 1), cand('b', 3)]))).toMatchObject({ canonicalUci: 'b' })
  })
})
