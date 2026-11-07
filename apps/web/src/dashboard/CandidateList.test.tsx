import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CandidateList } from './CandidateList'

const c = (san: string, uci: string, n: number, i: number) => ({
  candidateId: `550e8400-e29b-41d4-a716-4466554400${String(i).padStart(2, '0')}`,
  canonicalUci: uci,
  san,
  submissionCount: n,
})
const CANDIDATES = [c('e5', 'e7e5', 2, 1), c('Nf6', 'g8f6', 3, 2), c('c5', 'c7c5', 1, 3)]

const rows = () => screen.getAllByRole('row').slice(1) // without the header

describe('CandidateList', () => {
  it('lists each proposed move, numbered in the order first proposed', () => {
    render(<CandidateList candidates={CANDIDATES} totalSubmissions={6} open />)
    const r = rows()
    expect(r).toHaveLength(3)
    expect(within(r[0]).getByText('1')).toBeInTheDocument()
    expect(within(r[0]).getByText('e5')).toBeInTheDocument()
    expect(within(r[1]).getByText('2')).toBeInTheDocument()
    expect(within(r[1]).getByText('Nf6')).toBeInTheDocument()
    expect(within(r[2]).getByText('3')).toBeInTheDocument()
  })

  it('shows how many viewers back each move and each move’s share', () => {
    render(<CandidateList candidates={CANDIDATES} totalSubmissions={6} open />)
    expect(screen.getByRole('progressbar', { name: 'e5: 33% of viewers' })).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Nf6: 50% of viewers' })).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'c5: 17% of viewers' })).toBeInTheDocument()
    expect(within(rows()[1]).getAllByText('3').length).toBeGreaterThan(0)
  })

  it('marks the move with the most support as leading', () => {
    render(<CandidateList candidates={CANDIDATES} totalSubmissions={6} open />)
    expect(screen.getAllByText('Leading')).toHaveLength(1)
    expect(within(rows()[1]).getByText('Leading')).toBeInTheDocument()
  })

  it('marks moves level at the top as tied', () => {
    render(<CandidateList candidates={[c('e5', 'e7e5', 2, 1), c('Nf6', 'g8f6', 2, 2), c('c5', 'c7c5', 1, 3)]} totalSubmissions={5} open />)
    expect(screen.getAllByText('Tied')).toHaveLength(2)
    expect(screen.queryByText('Leading')).toBeNull()
  })

  it('once a move is chosen, marks it and drops the leading/tied tags', () => {
    render(<CandidateList candidates={CANDIDATES} totalSubmissions={6} chosenUci="g8f6" open={false} />)
    expect(within(rows()[1]).getByText('Chosen')).toBeInTheDocument()
    expect(screen.queryByText('Leading')).toBeNull()
    expect(screen.getAllByText('Chosen')).toHaveLength(1)
  })

  it('has no division by zero when there are no backers yet', () => {
    render(<CandidateList candidates={[c('e5', 'e7e5', 0, 1)]} totalSubmissions={0} open />)
    expect(screen.getByRole('progressbar', { name: 'e5: 0% of viewers' })).toBeInTheDocument()
  })

  it('invites proposals while the round is open and not otherwise', () => {
    const { rerender } = render(<CandidateList candidates={[]} totalSubmissions={0} open />)
    expect(screen.getByText('No proposals yet. Viewers can suggest a move in the chat.')).toBeInTheDocument()
    rerender(<CandidateList candidates={[]} totalSubmissions={0} open={false} />)
    expect(screen.getByText('No proposals to show.')).toBeInTheDocument()
  })

  it('reorders nothing: the numbers stay with the moves as support shifts', () => {
    const { rerender } = render(<CandidateList candidates={CANDIDATES} totalSubmissions={6} open />)
    rerender(<CandidateList candidates={[c('e5', 'e7e5', 5, 1), c('Nf6', 'g8f6', 3, 2), c('c5', 'c7c5', 1, 3)]} totalSubmissions={9} open />)
    expect(within(rows()[0]).getByText('e5')).toBeInTheDocument()
    expect(within(rows()[0]).getByText('Leading')).toBeInTheDocument()
  })
})

describe('CandidateList in Chaos', () => {
  it('shows each move’s chance of being picked, not its support, and names no leader', () => {
    render(<CandidateList candidates={CANDIDATES} totalSubmissions={6} open chaos={{ weighting: 'UNIFORM' }} />)
    expect(screen.getByRole('columnheader', { name: 'Chance' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Support' })).toBeNull()
    expect(screen.getAllByRole('progressbar', { name: /33% chance of being picked/ })).toHaveLength(3) // equal, whoever proposed them
    expect(screen.queryByText('Leading')).toBeNull()
    expect(screen.queryByText('Tied')).toBeNull()
  })

  it('weighted: popular moves have a bigger chance, but only up to the cap', () => {
    render(<CandidateList candidates={[c('e5', 'e7e5', 1, 1), c('Nf6', 'g8f6', 9, 2)]} totalSubmissions={10} open chaos={{ weighting: 'WEIGHTED' }} />)
    expect(screen.getByRole('progressbar', { name: 'e5: 25% chance of being picked' })).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Nf6: 75% chance of being picked' })).toBeInTheDocument() // 9 viewers count as 3
  })

  it('still marks the move that was picked', () => {
    render(<CandidateList candidates={CANDIDATES} totalSubmissions={6} open={false} chosenUci="g8f6" chaos={{ weighting: 'UNIFORM' }} />)
    expect(screen.getAllByText('Chosen')).toHaveLength(1)
  })
})
