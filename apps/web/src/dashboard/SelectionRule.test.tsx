import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SelectionRule } from './SelectionRule'

const rule = () => screen.getByTestId('selection-rule')

describe('SelectionRule', () => {
  it('names the rule in plain words for each mode', () => {
    const { rerender } = render(<SelectionRule mode="DEMOCRACY" settings={{ chaosWeighting: 'UNIFORM', tieBreak: 'RANDOM' }} />)
    expect(rule()).toHaveTextContent('Most viewers wins')
    rerender(<SelectionRule mode="BATTLE_ROYALE" settings={{ chaosWeighting: 'UNIFORM', tieBreak: 'RANDOM' }} />)
    expect(rule()).toHaveTextContent('Most viewers wins')
    rerender(<SelectionRule mode="CHAOS" settings={{ chaosWeighting: 'UNIFORM', tieBreak: 'RANDOM' }} />)
    expect(rule()).toHaveTextContent('Uniform random')
    rerender(<SelectionRule mode="CHAOS" settings={{ chaosWeighting: 'WEIGHTED', tieBreak: 'RANDOM' }} />)
    expect(rule()).toHaveTextContent('Weighted random')
  })

  it('explains the rule in a tooltip, including the cap for weighted Chaos', async () => {
    render(<SelectionRule mode="CHAOS" settings={{ chaosWeighting: 'WEIGHTED', tieBreak: 'RANDOM' }} />)
    await userEvent.hover(rule())
    expect(await screen.findByText(/no move counts for more than 3 viewers/)).toBeInTheDocument()
  })

  it('says how ties are settled in the viewer-count modes', async () => {
    render(<SelectionRule mode="DEMOCRACY" settings={{ chaosWeighting: 'UNIFORM', tieBreak: 'DETERMINISTIC' }} />)
    await userEvent.hover(rule())
    expect(await screen.findByText(/a tie goes to the move proposed first/)).toBeInTheDocument()
  })
})
