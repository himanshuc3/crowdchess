import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RoundTimer } from './RoundTimer'
import type { RoundView } from './state'

const NOW = new Date('2026-11-07T12:00:00.000Z')
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

const round = (over: Partial<RoundView> = {}): RoundView => ({
  id: 'r1',
  ply: 1,
  fenAtOpen: null,
  status: 'OPEN',
  closesAt: new Date(NOW.getTime() + 20_000).toISOString(),
  extended: false,
  candidates: [],
  totalSubmissions: 0,
  selectedMove: null,
  selectedSan: null,
  ...over,
})

describe('RoundTimer', () => {
  it('counts down the time viewers have left', () => {
    render(<RoundTimer round={round()} />)
    expect(screen.getByText('Time left to propose')).toBeInTheDocument()
    expect(screen.getByText('00:20')).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(5_000))
    expect(screen.getByText('00:15')).toBeInTheDocument()
  })

  it('stops at zero rather than going negative', () => {
    render(<RoundTimer round={round({ closesAt: new Date(NOW.getTime() + 2_000).toISOString() })} />)
    act(() => void vi.advanceTimersByTime(10_000))
    expect(screen.getByText('00:00')).toBeInTheDocument()
  })

  it('restarts from the new deadline when the round is extended, and says why', () => {
    const { rerender } = render(<RoundTimer round={round({ closesAt: new Date(NOW.getTime() + 1_000).toISOString() })} />)
    act(() => void vi.advanceTimersByTime(1_000))
    rerender(<RoundTimer round={round({ closesAt: new Date(NOW.getTime() + 1_000 + 5_000).toISOString(), extended: true })} />)
    expect(screen.getByText('00:05')).toBeInTheDocument()
    expect(screen.getByText('Extra time: nobody has proposed a move')).toBeInTheDocument()
  })

  it('does not show extra time on an ordinary round', () => {
    render(<RoundTimer round={round()} />)
    expect(screen.queryByText(/Extra time/)).toBeNull()
  })

  it.each([
    [null, 'No round yet'],
    [round({ status: 'CLOSED' }), 'Round closed'],
    [round({ status: 'CONFIRMED' }), 'Round closed'],
    [round({ closesAt: null }), 'Round open'],
  ])('shows a plain message when there is nothing to count down (%#)', (r, text) => {
    render(<RoundTimer round={r} />)
    expect(screen.getByText(text)).toBeInTheDocument()
  })
})
