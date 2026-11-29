import { Component, type ReactNode } from 'react'
import { Chessboard } from 'react-chessboard'
import { useTheme } from '../theme/ThemeProvider'
import { colors, cssVar } from '../theme/tokens'

export interface ChessBoardViewProps {
  fen: string
  /** The side shown at the bottom: the streamer's colour, so the board looks as it does on their Lichess. */
  orientation: 'white' | 'black'
  /** A move to point out, as UCI (`e7e5`). */
  highlight?: string | null
  /** Slide pieces when the position changes. Needs a board with a measurable width. */
  animate?: boolean
}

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
      <div role="alert" style={{ padding: 16, border: `1px dashed ${cssVar.border}`, borderRadius: cssVar.radiusMd }}>
        <div>The board could not be drawn here. The position is:</div>
        <code style={{ wordBreak: 'break-all' }}>{this.props.fen}</code>
      </div>
    )
  }
}

/** A read-only board that mirrors the position Lichess reports. Nothing here can make a move. */
export function ChessBoardView({ fen, orientation, highlight, animate = true }: ChessBoardViewProps) {
  const { mode } = useTheme()
  // SVG attributes take a literal colour (not a CSS variable), so the arrow reads the token value directly.
  const arrow = highlight && /^[a-h][1-8][a-h][1-8]/.test(highlight) ? [{ startSquare: highlight.slice(0, 2), endSquare: highlight.slice(2, 4), color: colors[mode].action }] : []
  return (
    <div role="img" aria-label={`Chess board, ${orientation} at the bottom`} data-fen={fen} data-orientation={orientation} className="cc-board">
      <BoardBoundary resetKey={fen + orientation} fen={fen}>
      <Chessboard
        options={{
          id: 'dashboard-board',
          position: fen,
          boardOrientation: orientation,
          allowDragging: false,
          allowDrawingArrows: false,
          arrows: arrow,
          darkSquareStyle: { backgroundColor: cssVar.boardDark },
          lightSquareStyle: { backgroundColor: cssVar.boardLight },
          boardStyle: { borderRadius: cssVar.radiusMd, overflow: 'hidden' },
          showAnimations: animate,
          animationDurationInMs: 200,
        }}
      />
      </BoardBoundary>
    </div>
  )
}
