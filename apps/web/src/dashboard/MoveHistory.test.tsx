import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MoveHistory } from './MoveHistory'

const rows = () => screen.getAllByRole('row').slice(1)

describe('MoveHistory', () => {
  it('says so when no moves have been played', () => {
    render(<MoveHistory moves={[]} />)
    expect(screen.getByText('No moves yet.')).toBeInTheDocument()
  })

  it('lays the moves out one full move per row, White then Black', () => {
    render(<MoveHistory moves={['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']} />)
    expect(rows()).toHaveLength(3)
    const cells = (i: number) => within(rows()[i]).getAllByRole('cell').map((c) => c.textContent)
    expect(cells(0)).toEqual(['1.', 'e4', 'e5'])
    expect(cells(1)).toEqual(['2.', 'Nf3', 'Nc6'])
    expect(cells(2)).toEqual(['3.', 'Bb5', '']) // Black has not replied yet
  })

  it('emphasises only the latest move', () => {
    const { rerender } = render(<MoveHistory moves={['e4', 'e5']} />)
    expect(screen.getByTestId('last-move')).toHaveTextContent('e5')
    rerender(<MoveHistory moves={['e4', 'e5', 'Nf3']} />)
    expect(screen.getByTestId('last-move')).toHaveTextContent('Nf3')
    expect(screen.getAllByTestId('last-move')).toHaveLength(1)
  })

  it('keeps notation exactly as given (captures, checks, castling, promotion)', () => {
    render(<MoveHistory moves={['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'O-O', 'Bg4+', 'h3', 'Bxe2', 'a4', 'a8=Q#']} />)
    for (const san of ['exd5', 'Qxd5', 'O-O', 'Bg4+', 'a8=Q#']) expect(screen.getByText(san)).toBeInTheDocument()
  })
})
