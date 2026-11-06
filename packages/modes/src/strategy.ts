import type { GameMode } from '@crowdchess/contracts'

/** A legal candidate move for the current round: one entry per distinct move. */
export interface StrategyCandidate {
  candidateId: string
  canonicalUci: string
  san: string
  /**
   * How many viewers are currently proposing this move. A viewer backs one move at a time, so
   * this is the move's support: several viewers proposing the same move is how an audience agrees.
   */
  submissionCount: number
}

/** Everything a strategy may look at when choosing a move. */
export interface SelectionContext {
  roundId: string
  fen: string
  ply: number
  candidates: readonly StrategyCandidate[]
}

export type SelectionResult =
  | { selected: true; candidateId: string; canonicalUci: string; reason: string }
  | { selected: false; reason: string }

/**
 * How a game mode turns the audience's candidates into one move.
 * Strategies are pure with respect to the database: the game manager re-validates whatever they
 * return against the current position, so a strategy cannot cause an illegal move to be played.
 */
export interface GameModeStrategy {
  readonly mode: GameMode
  select(context: SelectionContext): SelectionResult | Promise<SelectionResult>
}
