import { getLegalMoves } from '@crowdchess/chess'
import type { GameModeStrategy } from '@crowdchess/modes'

/** Moves the Phase 1 bot prefers, in order, when they are legal. */
const PREFERRED = ['e7e5', 'g8f6', 'b8c6', 'd7d5', 'c7c5', 'e2e4', 'g1f3', 'd2d4', 'b1c3', 'f8c5', 'f1c4']

/**
 * The bot's move before the audience can choose one (Phase 1): the first preferred move that is
 * legal, otherwise the alphabetically first legal move. Deterministic, so tests can predict it.
 * Returns null when there is no legal move (the game is over).
 */
export function chooseHardcodedMove(fen: string): string | null {
  const legal = getLegalMoves(fen)
  if (legal.length === 0) return null
  return PREFERRED.find((m) => legal.includes(m)) ?? [...legal].sort()[0]
}

/**
 * Placeholder selection until Democracy mode (Task 15): the candidate put forward first. With no
 * audience input that is the hardcoded bot move the loop adds as a fallback.
 */
export const firstCandidateStrategy: GameModeStrategy = {
  mode: 'DEMOCRACY',
  select({ candidates }) {
    const [first] = candidates
    if (!first) return { selected: false, reason: 'no candidate' }
    return { selected: true, candidateId: first.candidateId, canonicalUci: first.canonicalUci, reason: 'first candidate (placeholder until a game mode picks)' }
  },
}
