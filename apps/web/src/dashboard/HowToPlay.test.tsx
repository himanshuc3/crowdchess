import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HowToPlay } from './HowToPlay'

describe('HowToPlay', () => {
  it('shows the chat syntax viewers can use', () => {
    render(<HowToPlay />)
    for (const example of ['e4', 'Nf3', 'e2e4', '!move e4']) expect(screen.getByText(example)).toBeInTheDocument()
  })

  it('says viewers act in the chat, not on this page', () => {
    render(<HowToPlay />)
    expect(screen.getByText(/from the YouTube chat, not from this page/)).toBeInTheDocument()
  })

  it('explains that proposing the same move adds support and that a viewer backs one move at a time', () => {
    render(<HowToPlay />)
    expect(screen.getByText(/other viewers propose the same move, it gains support/)).toBeInTheDocument()
    expect(screen.getByText(/backs one move at a time/)).toBeInTheDocument()
  })

  it('does not mention voting, which does not exist', () => {
    const { container } = render(<HowToPlay />)
    expect(container.textContent).not.toMatch(/\bvot/i)
  })
})

describe('HowToPlay in Chaos', () => {
  it('says the pick is random, and only then', () => {
    const { rerender } = render(<HowToPlay mode="CHAOS" />)
    expect(screen.getByText(/one of the proposed moves is picked at random/)).toBeInTheDocument()
    rerender(<HowToPlay mode="DEMOCRACY" />)
    expect(screen.queryByText(/picked at random/)).toBeNull()
  })
})
