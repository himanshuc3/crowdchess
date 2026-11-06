import { validateMove } from './moves.js'
import { loadPosition } from './position.js'

export { InvalidFenError } from './position.js'

export type Side = 'white' | 'black'

/** Side to move in the given position. */
export function whoseTurn(fen: string): Side {
  return loadPosition(fen).turn() === 'w' ? 'white' : 'black'
}

export function isCheck(fen: string): boolean {
  return loadPosition(fen).isCheck()
}

export function isCheckmate(fen: string): boolean {
  return loadPosition(fen).isCheckmate()
}

export function isStalemate(fen: string): boolean {
  return loadPosition(fen).isStalemate()
}

/**
 * True for checkmate, stalemate, insufficient material and the 50-move rule.
 * Threefold repetition needs move history, which a FEN does not carry, so it is never detected here.
 * Lichess remains the authority on game results.
 */
export function isGameOver(fen: string): boolean {
  return loadPosition(fen).isGameOver()
}

/** Every legal move in the position, in canonical UCI (e.g. `e2e4`, `e7e8q`, `e1g1`). */
export function getLegalMoves(fen: string): string[] {
  return loadPosition(fen)
    .moves({ verbose: true })
    .map((m) => m.from + m.to + (m.promotion ?? ''))
}

/** Plays a legal UCI move and returns the resulting FEN. Throws if the move is not legal. */
export function applyMove(fen: string, uci: string): string {
  const chess = loadPosition(fen)
  const match = chess
    .moves({ verbose: true })
    .find((m) => m.from + m.to + (m.promotion ?? '') === uci.toLowerCase())
  if (!match) throw new Error(`Illegal move ${uci} in position ${fen}`)
  chess.move({ from: match.from, to: match.to, promotion: match.promotion })
  return chess.fen()
}

/** Half-move count of the position: 0 at the start, 1 after White's first move, and so on. */
export function plyOf(fen: string): number {
  const chess = loadPosition(fen)
  const fullmove = Number(chess.fen().split(' ')[5])
  return (fullmove - 1) * 2 + (chess.turn() === 'b' ? 1 : 0)
}

export interface Replay {
  /** Position after the last move. */
  fen: string
  /** Every move in SAN, in order. */
  san: string[]
  /** The side that played the last move, or null if there were none. */
  lastMover: Side | null
}

/**
 * Plays UCI moves from a start position (the standard one if `initialFen` is null) and returns
 * the final position and SAN list. Throws if any move is illegal, which means the move list and
 * start position do not belong together.
 */
export function replayMoves(initialFen: string | null, uciMoves: readonly string[]): Replay {
  let fen = initialFen ?? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
  const san: string[] = []
  let lastMover: Side | null = null
  for (const uci of uciMoves) {
    const parsed = validateMove(uci, fen)
    if (!parsed.valid) throw new Error(`Illegal move ${uci} (${parsed.reason}) in position ${fen}`)
    lastMover = whoseTurn(fen)
    san.push(parsed.move.san)
    fen = applyMove(fen, parsed.move.uci)
  }
  return { fen, san, lastMover }
}
