import type { GameMode, SessionSettings } from '@crowdchess/contracts'
import type { GameModeStrategy, SelectionContext, SelectionResult, StrategyCandidate } from './strategy.js'

export interface DemocracyOptions {
  /** RANDOM picks among tied leaders; DETERMINISTIC always resolves a tie the same way. */
  tieBreak?: SessionSettings['tieBreak']
  /** Returns a number in [0, 1). Injected so tests can control the draw. */
  random?: () => number
}

/**
 * Democracy: the candidate with the most votes wins.
 *
 * Ties (including the case where nobody has a vote) are settled by the tie-break:
 * - RANDOM: uniformly among the tied leaders.
 * - DETERMINISTIC: the one more viewers put forward, then the one put forward first. The same
 *   input always gives the same answer.
 *
 * Candidates arrive ordered by when each move was first put forward.
 */
export function createDemocracyStrategy(options: DemocracyOptions = {}): GameModeStrategy {
  const tieBreak = options.tieBreak ?? 'RANDOM'
  const random = options.random ?? Math.random

  return {
    mode: 'DEMOCRACY',
    select({ candidates }: SelectionContext): SelectionResult {
      if (candidates.length === 0) return { selected: false, reason: 'no candidates' }

      const top = Math.max(...candidates.map((c) => c.voteCount))
      const leaders = candidates.filter((c) => c.voteCount === top)
      const totalVotes = candidates.reduce((sum, c) => sum + c.voteCount, 0)
      const tally = `${top} of ${totalVotes} vote${totalVotes === 1 ? '' : 's'}`

      if (leaders.length === 1) return win(leaders[0], `most votes (${tally})`)

      const [winner, how] = tieBreak === 'RANDOM' ? pickRandom(leaders, random) : pickDeterministic(leaders)
      const field = top === 0 ? 'no votes cast' : `tied at ${top} vote${top === 1 ? '' : 's'}`
      return win(winner, `${field} between ${leaders.length} moves; ${how}`)
    },
  }
}

function win(candidate: StrategyCandidate, reason: string): SelectionResult {
  return { selected: true, candidateId: candidate.candidateId, canonicalUci: candidate.canonicalUci, reason }
}

function pickRandom(leaders: readonly StrategyCandidate[], random: () => number): [StrategyCandidate, string] {
  const index = Math.min(leaders.length - 1, Math.floor(random() * leaders.length))
  return [leaders[index], 'chosen at random']
}

function pickDeterministic(leaders: readonly StrategyCandidate[]): [StrategyCandidate, string] {
  // Array.prototype.sort is stable, so candidates level on submissions keep their first-submitted order.
  const sorted = [...leaders].sort((a, b) => b.submissionCount - a.submissionCount)
  const winner = sorted[0]
  const level = sorted.filter((c) => c.submissionCount === winner.submissionCount)
  return [winner, level.length === 1 ? 'most viewers proposed it' : 'proposed first']
}

/**
 * The strategy for a mode, or null for modes not implemented yet (Battle Royale and Chaos arrive
 * in later tasks).
 */
export function createStrategy(mode: GameMode, settings: Pick<SessionSettings, 'tieBreak'>, random?: () => number): GameModeStrategy | null {
  if (mode === 'DEMOCRACY') return createDemocracyStrategy({ tieBreak: settings.tieBreak, random })
  return null
}
