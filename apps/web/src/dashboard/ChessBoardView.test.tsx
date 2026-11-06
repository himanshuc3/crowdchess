import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChessBoardView } from './ChessBoardView'

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

const pieceOn = (container: HTMLElement, square: string) => container.querySelector(`[data-square="${square}"] [data-piece]`)?.getAttribute('data-piece') ?? null

describe('ChessBoardView', () => {
  it('draws the position it is given', () => {
    const { container } = render(<ChessBoardView fen={START} orientation="white" />)
    expect(container.querySelectorAll('[data-square]')).toHaveLength(64)
    expect(container.querySelectorAll('[data-piece]')).toHaveLength(32)
    expect(pieceOn(container, 'e1')).toBe('wK')
    expect(pieceOn(container, 'e8')).toBe('bK')
    expect(pieceOn(container, 'e4')).toBeNull()
  })

  it('follows the position when it changes', () => {
    const { container, rerender } = render(<ChessBoardView fen={START} orientation="white" animate={false} />)
    rerender(<ChessBoardView fen={AFTER_E4} orientation="white" animate={false} />)
    expect(pieceOn(container, 'e4')).toBe('wP')
    expect(pieceOn(container, 'e2')).toBeNull()
  })

  it('does not take the page down when the board cannot be measured, and recovers on the next position', () => {
    // jsdom gives every element zero width, which is what makes the board library throw while animating.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container, rerender } = render(<ChessBoardView fen={START} orientation="white" />)
    rerender(<ChessBoardView fen={AFTER_E4} orientation="white" />)
    expect(screen.getByRole('alert')).toHaveTextContent('The board could not be drawn here')
    expect(screen.getByRole('alert')).toHaveTextContent(AFTER_E4)

    // a later position tries again (without the animation that failed)
    rerender(<ChessBoardView fen={START} orientation="white" animate={false} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(container.querySelectorAll('[data-piece]')).toHaveLength(32)
    quiet.mockRestore()
  })

  it('is read-only: no piece can be picked up', () => {
    const { container } = render(<ChessBoardView fen={START} orientation="white" />)
    const draggable = container.querySelectorAll('[aria-roledescription="draggable"]')
    expect(draggable.length).toBeGreaterThan(0)
    for (const el of draggable) expect(el).toHaveAttribute('aria-disabled', 'true')
  })

  it('shows the streamer’s side at the bottom', () => {
    const white = render(<ChessBoardView fen={START} orientation="white" />)
    const whiteSquares = [...white.container.querySelectorAll('[data-square]')].map((e) => e.getAttribute('data-square'))
    expect(whiteSquares[0]).toBe('a8')
    expect(screen.getByRole('img')).toHaveAccessibleName('Chess board, white at the bottom')
    white.unmount()

    const black = render(<ChessBoardView fen={START} orientation="black" />)
    const blackSquares = [...black.container.querySelectorAll('[data-square]')].map((e) => e.getAttribute('data-square'))
    expect(blackSquares[0]).toBe('h1')
    expect(screen.getByRole('img')).toHaveAccessibleName('Chess board, black at the bottom')
  })

  it('points out a move with an arrow, and ignores anything that is not a move', () => {
    const withArrow = render(<ChessBoardView fen={AFTER_E4} orientation="white" highlight="e7e5" />)
    expect(withArrow.container.querySelector('svg line, svg path[marker-end], svg polygon, svg [data-arrow], svg[class*="arrow"] *')).not.toBeNull()
    withArrow.unmount()
    for (const bad of [null, undefined, '', 'nonsense', 'e9e5']) {
      const view = render(<ChessBoardView fen={AFTER_E4} orientation="white" highlight={bad as string} />)
      expect(view.container.querySelector('[data-piece]')).not.toBeNull() // still renders
      view.unmount()
    }
  })

  it('exposes the position for tests and tools', () => {
    render(<ChessBoardView fen={AFTER_E4} orientation="white" />)
    expect(screen.getByRole('img')).toHaveAttribute('data-fen', AFTER_E4)
  })
})
