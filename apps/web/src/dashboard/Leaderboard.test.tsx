import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HowToPlay } from './HowToPlay'
import { Leaderboard } from './Leaderboard'

const entry = (viewerId: string, viewerDisplayName: string, points: number, rank: number) => ({ viewerId, viewerDisplayName, points, rank })
const rows = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))

describe('Leaderboard', () => {
  it('lists rank, viewer and points, best first', () => {
    render(<Leaderboard entries={[entry('a', 'Alice', 30, 1), entry('b', 'Bob', 20, 2), entry('c', 'Carol', 10, 3)]} />)
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Rank', 'Viewer', 'Points'])
    expect(rows()).toEqual([['1', 'Alice', '30'], ['2', 'Bob', '20'], ['3', 'Carol', '10']])
  })

  it('shows viewers on equal points with the same rank', () => {
    render(<Leaderboard entries={[entry('a', 'Alice', 20, 1), entry('b', 'Bob', 10, 2), entry('c', 'Carol', 10, 2), entry('d', 'Dan', 0, 4)]} />)
    expect(rows().map((r) => r[0])).toEqual(['1', '2', '2', '4'])
  })

  it('has a name for viewers YouTube gave none for', () => {
    render(<Leaderboard entries={[entry('a', '', 10, 1)]} />)
    expect(rows()).toEqual([['1', 'Anonymous viewer', '10']])
  })

  it('says how to score when nobody has yet', () => {
    render(<Leaderboard entries={[]} />)
    expect(screen.getByText(/No points yet/)).toBeInTheDocument()
    expect(screen.getByText(/earn 10 points/)).toBeInTheDocument()
  })

  it('follows the standings as they change', () => {
    const { rerender } = render(<Leaderboard entries={[entry('a', 'Alice', 10, 1), entry('b', 'Bob', 10, 1)]} />)
    rerender(<Leaderboard entries={[entry('a', 'Alice', 20, 1), entry('b', 'Bob', 10, 2)]} />)
    expect(rows()).toEqual([['1', 'Alice', '20'], ['2', 'Bob', '10']])
  })
})

describe('HowToPlay in Battle Royale', () => {
  it('explains the points only in Battle Royale', () => {
    const { rerender } = render(<HowToPlay mode="BATTLE_ROYALE" />)
    expect(screen.getByText(/earns 10 points, once per round/)).toBeInTheDocument()
    rerender(<HowToPlay mode="DEMOCRACY" />)
    expect(screen.queryByText(/10 points/)).toBeNull()
  })
})
