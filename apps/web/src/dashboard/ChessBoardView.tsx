import { Component, type ReactNode } from 'react'
import { Chessboard } from 'react-chessboard'
import { cn } from '@/lib/utils'

export interface ChessBoardViewProps {
  fen: string
  /** The side shown at the bottom: the streamer's colour, so the board looks as it does on their Lichess. */
  orientation: 'white' | 'black'
  /** A move to point out with an arrow, as UCI (`e7e5`). */
  highlight?: string | null
  /** The squares of the move just played, tinted. */
  lastMove?: { from: string; to: string } | null
  /** Slide pieces when the position changes. Needs a board with a measurable width. */
  animate?: boolean
  /** The chat is choosing a move: the board is outlined to say so. */
  voting?: boolean
}

const LAST_MOVE_FILL = { backgroundColor: 'var(--board-last)' }

/**
 * The board library measures its squares when it animates and throws if they have no width (a board
 * inside a hidden or collapsed container). One broken widget must not blank the dashboard, so the
 * board is fenced off; it recovers the next time the position changes.
 */
class BoardBoundary extends Component<{ resetKey: string; fen: string; children: ReactNode }, { failed: boolean; key: string }> {
  state = { failed: false, key: this.props.resetKey }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  static getDerivedStateFromProps(props: { resetKey: string }, state: { failed: boolean; key: string }) {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="rounded-base border-(length:--border-width) border-dashed border-border p-4 text-sm">
        <div>The board could not be drawn here. The position is:</div>
        <code className="break-all">{this.props.fen}</code>
      </div>
    )
  }
}

/** A read-only board that mirrors the position Lichess reports. Nothing here can make a move. */
export function ChessBoardView({ fen, orientation, highlight, lastMove, animate = true, voting = false }: ChessBoardViewProps) {
  // SVG attributes take a literal colour (not a CSS variable), so the arrow uses the theme's value, read when drawn.
  const arrowColor = typeof document === 'undefined' ? 'currentColor' : getComputedStyle(document.documentElement).getPropertyValue('--main').trim() || 'currentColor'
  const arrow = highlight && /^[a-h][1-8][a-h][1-8]/.test(highlight) ? [{ startSquare: highlight.slice(0, 2), endSquare: highlight.slice(2, 4), color: arrowColor }] : []
  const squareStyles = lastMove ? { [lastMove.from]: LAST_MOVE_FILL, [lastMove.to]: LAST_MOVE_FILL } : {}

  return (
    <div
      role="img"
      aria-label={`Chess board, ${orientation} at the bottom`}
      data-fen={fen}
      data-orientation={orientation}
      data-voting={voting || undefined}
      className={cn('w-full overflow-hidden rounded-base border-(length:--border-width) border-border bg-secondary-background shadow-shadow', voting && 'border-chart-1')}
    >
      <BoardBoundary resetKey={fen + orientation} fen={fen}>
        <Chessboard
          options={{
            id: 'dashboard-board',
            position: fen,
            boardOrientation: orientation,
            allowDragging: false,
            allowDrawingArrows: false,
            arrows: arrow,
            showNotation: false,
            darkSquareStyle: { backgroundColor: 'var(--board-dark)' },
            lightSquareStyle: { backgroundColor: 'var(--board-light)' },
            squareStyles,
            boardStyle: { borderRadius: 0 },
            showAnimations: animate,
            animationDurationInMs: 200,
          }}
        />
      </BoardBoundary>
    </div>
  )
}
