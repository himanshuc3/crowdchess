import type { GameMode, SessionSettings } from '@crowdchess/contracts'
import { createBattleRoyaleStrategy } from './battle-royale.js'
import { createChaosStrategy } from './chaos.js'
import type { GameModeStrategy, SelectionContext, SelectionResult, StrategyCandidate } from './strategy.js'

export interface DemocracyOptions {
  /** RANDOM picks among tied leaders; DETERMINISTIC picks the move proposed first. */
  tieBreak?: SessionSettings['tieBreak']
  /** Returns a number in [0, 1). Injected so tests can control the draw. */
  random?: () => number
}

/**
 * Democracy: the move proposed by the most viewers wins.
 *
 * There is no separate vote. A viewer proposes a move, and other viewers proposing the same move
 * add their weight to it. Candidates arrive ordered by when each move was first proposed, one per
 * distinct move, and each viewer backs a single move at a time.
 *
 * A tie is settled by the tie-break:
 * - RANDOM: uniformly among the tied leaders.
 * - DETERMINISTIC: the move proposed first, so the same input always gives the same answer.
 */
export function createDemocracyStrategy(options: DemocracyOptions = {}): GameModeStrategy {
  const tieBreak = options.tieBreak ?? 'RANDOM'
  const random = options.random ?? Math.random

  return {
    mode: 'DEMOCRACY',
    select({ candidates }: SelectionContext): SelectionResult {
      if (candidates.length === 0) return { selected: false, reason: 'no candidates' }

      const top = Math.max(...candidates.map((c) => c.submissionCount))
      const leaders = candidates.filter((c) => c.submissionCount === top)
      const total = candidates.reduce((sum, c) => sum + c.submissionCount, 0)
      const tally = `${top} of ${total} viewer${total === 1 ? '' : 's'}`

      if (leaders.length === 1) return win(leaders[0], `most support (${tally})`)

      const [winner, how] = tieBreak === 'RANDOM' ? pickRandom(leaders, random) : [leaders[0], 'proposed first']
      return win(winner, `tied at ${top} viewer${top === 1 ? '' : 's'} between ${leaders.length} moves; ${how}`)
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

/**
 * The strategy for a mode, or null for a mode that has none.
 */
export function createStrategy(mode: GameMode, settings: Pick<SessionSettings, 'tieBreak'> & Partial<Pick<SessionSettings, 'chaosWeighting'>>, random?: () => number): GameModeStrategy | null {
  if (mode === 'DEMOCRACY') return createDemocracyStrategy({ tieBreak: settings.tieBreak, random })
  if (mode === 'BATTLE_ROYALE') return createBattleRoyaleStrategy({ tieBreak: settings.tieBreak, random })
  if (mode === 'CHAOS') return createChaosStrategy({ weighting: settings.chaosWeighting, random })
  return null
}
