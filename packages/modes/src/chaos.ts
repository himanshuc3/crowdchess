import type { GameMode, SessionSettings } from '@crowdchess/contracts'
import type { GameModeStrategy, SelectionContext, SelectionResult, StrategyCandidate } from './strategy.js'

/**
 * In weighted Chaos, no move counts for more than this many viewers. Without a cap a coordinated
 * crowd could make the outcome nearly certain; with it, popularity helps but never decides.
 */
export const CHAOS_WEIGHT_CAP = 3

export type ChaosWeighting = SessionSettings['chaosWeighting']

export interface ChaosOptions {
  weighting?: ChaosWeighting
  cap?: number
  /** Returns a number in [0, 1). Injected so tests can control the draw. */
  random?: () => number
}

/** How much a candidate counts for: 1 in uniform mode, its backers up to the cap in weighted mode. */
export function chaosWeight(candidate: Pick<StrategyCandidate, 'submissionCount'>, weighting: ChaosWeighting, cap = CHAOS_WEIGHT_CAP): number {
  return weighting === 'WEIGHTED' ? Math.max(1, Math.min(cap, candidate.submissionCount)) : 1
}

/** The probability of each candidate being picked, in the order given. The dashboard shows these. */
export function chaosOdds(candidates: readonly Pick<StrategyCandidate, 'submissionCount'>[], weighting: ChaosWeighting, cap = CHAOS_WEIGHT_CAP): number[] {
  const weights = candidates.map((c) => chaosWeight(c, weighting, cap))
  const total = weights.reduce((a, b) => a + b, 0)
  return weights.map((w) => (total === 0 ? 0 : w / total))
}

/**
 * Chaos: one of the proposed moves, picked at random.
 *
 * Candidates are already one per distinct legal move, and each viewer backs one move at a time, so a
 * viewer repeating a message adds nothing. UNIFORM gives every move the same chance whoever proposed
 * it; WEIGHTED gives a move a share equal to its backers, capped at `CHAOS_WEIGHT_CAP`.
 */
export function createChaosStrategy(options: ChaosOptions = {}): GameModeStrategy {
  const weighting = options.weighting ?? 'UNIFORM'
  const cap = options.cap ?? CHAOS_WEIGHT_CAP
  const random = options.random ?? Math.random

  return {
    mode: 'CHAOS',
    select({ candidates }: SelectionContext): SelectionResult {
      if (candidates.length === 0) return { selected: false, reason: 'no candidates' }
      const weights = candidates.map((c) => chaosWeight(c, weighting, cap))
      const total = weights.reduce((a, b) => a + b, 0)

      // Walk the cumulative weights until the draw is inside a candidate's share.
      let point = Math.min(random(), 0.999999999) * total
      let index = candidates.length - 1
      for (let i = 0; i < candidates.length; i++) {
        if (point < weights[i]) {
          index = i
          break
        }
        point -= weights[i]
      }
      const winner = candidates[index]
      const chance = Math.round((weights[index] / total) * 100)
      const how = weighting === 'WEIGHTED' ? `weighted by viewers (up to ${cap} each)` : 'every move equally likely'
      return {
        selected: true,
        candidateId: winner.candidateId,
        canonicalUci: winner.canonicalUci,
        reason: `picked at random from ${candidates.length} move${candidates.length === 1 ? '' : 's'}; ${how}; this one had a ${chance}% chance`,
      }
    },
  }
}

/** The label for the rule, as the dashboard shows it. */
export function describeSelectionRule(mode: GameMode, settings: Pick<SessionSettings, 'chaosWeighting' | 'tieBreak'>): { label: string; detail: string } {
  if (mode === 'CHAOS') {
    return settings.chaosWeighting === 'WEIGHTED'
      ? { label: 'Weighted random', detail: `One proposed move is picked at random. A move with more viewers behind it is more likely, but no move counts for more than ${CHAOS_WEIGHT_CAP} viewers.` }
      : { label: 'Uniform random', detail: 'One proposed move is picked at random. Every different move is equally likely, however many viewers proposed it.' }
  }
  const tie = settings.tieBreak === 'RANDOM' ? 'a tie is settled at random' : 'a tie goes to the move proposed first'
  return { label: 'Most viewers wins', detail: `The move proposed by the most viewers is played; ${tie}.` }
}
