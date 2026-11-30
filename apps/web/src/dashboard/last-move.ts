import { Chess } from '@crowdchess/chess'

/** The squares of the latest move in a game given as standard notation from the starting position, or null if it cannot be replayed. */
export function lastMoveSquares(moveList: string[]): { from: string; to: string } | null {
  if (moveList.length === 0) return null
  try {
    const game = new Chess()
    let last: { from: string; to: string } | null = null
    for (const san of moveList) {
      const move = game.move(san)
      last = { from: move.from, to: move.to }
    }
    return last
  } catch {
    return null // a game from another starting position, or a list this cannot follow: show no highlight rather than a wrong one
  }
}
