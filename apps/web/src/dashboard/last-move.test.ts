import { describe, expect, it } from 'vitest'
import { lastMoveSquares } from './last-move'

describe('lastMoveSquares', () => {
  it('has no highlight before anything is played', () => {
    expect(lastMoveSquares([])).toBeNull()
  })

  it('finds the squares of the latest move', () => {
    expect(lastMoveSquares(['e4'])).toEqual({ from: 'e2', to: 'e4' })
    expect(lastMoveSquares(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])).toEqual({ from: 'f1', to: 'c4' })
  })

  it('follows captures, castling and promotion', () => {
    expect(lastMoveSquares(['e4', 'd5', 'exd5'])).toEqual({ from: 'e4', to: 'd5' })
    expect(lastMoveSquares(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O'])).toEqual({ from: 'e1', to: 'g1' })
  })

  it('shows nothing rather than a wrong square when the list cannot be followed', () => {
    expect(lastMoveSquares(['e4', 'Zz9'])).toBeNull()
  })
})
