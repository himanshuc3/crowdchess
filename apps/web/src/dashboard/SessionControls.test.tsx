import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { availableActions, SessionControls, SessionStatus } from './SessionControls'

describe('availableActions', () => {
  it.each([
    ['DRAFT', ['start']],
    ['CONNECTING_YOUTUBE', ['pause', 'stop']],
    ['WAITING_FOR_LICHESS_CHALLENGE', ['pause', 'stop']],
    ['STREAMER_TURN', ['pause', 'stop']],
    ['AUDIENCE_TURN', ['pause', 'stop']],
    ['MOVE_SUBMITTING', ['pause', 'stop']],
    ['PAUSED', ['resume', 'stop']],
    ['COMPLETED', []],
    ['ABORTED', []],
    ['FAILED', []],
  ])('%s → %j', (status, actions) => expect(availableActions(status)).toEqual(actions))
})

const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent?.trim())

describe('SessionStatus', () => {
  it('shows the status in words', () => {
    const { rerender } = render(<SessionStatus status="STREAMER_TURN" />)
    expect(screen.getByTestId('session-status')).toHaveTextContent('Your move')
    rerender(<SessionStatus status="AUDIENCE_TURN" />)
    expect(screen.getByTestId('session-status')).toHaveTextContent('Viewers are choosing')
    rerender(<SessionStatus status="WAITING_FOR_LICHESS_CHALLENGE" />)
    expect(screen.getByTestId('session-status')).toHaveTextContent('Waiting for your challenge on Lichess')
  })
})

describe('SessionControls', () => {
  it('offers pause and end in a running session, resume and end when paused, nothing when over', () => {
    const { rerender } = render(<SessionControls status="STREAMER_TURN" onAction={vi.fn()} />)
    expect(buttons()).toEqual(['Pause voting', 'End session'])
    rerender(<SessionControls status="PAUSED" onAction={vi.fn()} />)
    expect(buttons()).toEqual(['Resume voting', 'End session'])
    rerender(<SessionControls status="COMPLETED" onAction={vi.fn()} />)
    expect(buttons()).toEqual([])
    expect(screen.getByText('This session has ended.')).toBeInTheDocument()
  })

  it('asks before pausing, and only pauses on confirmation', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="STREAMER_TURN" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /Pause voting/ }))
    expect(await screen.findByText('Pause the session?')).toBeInTheDocument()
    expect(onAction).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }))
    expect(onAction).toHaveBeenCalledWith('pause')
  })

  it('ending needs a confirmation that says what ending does', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="STREAMER_TURN" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /End session/ }))
    expect(await screen.findByText('End the session?')).toBeInTheDocument()
    expect(screen.getByText(/ends the session and the game on Lichess/)).toBeInTheDocument()
    expect(onAction).not.toHaveBeenCalled()

    const confirm = (await screen.findAllByRole('button', { name: 'End session' })).at(-1)!
    await userEvent.click(confirm)
    expect(onAction).toHaveBeenCalledWith('stop')
  })

  it('declining the confirmation does nothing', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="STREAMER_TURN" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /End session/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Keep going' }))
    expect(onAction).not.toHaveBeenCalled()
  })

  it('resumes straight away, without asking', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="PAUSED" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /Resume voting/ }))
    expect(onAction).toHaveBeenCalledWith('resume')
  })

  it('starts a draft session', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="DRAFT" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /Start/ }))
    expect(onAction).toHaveBeenCalledWith('start')
  })

  it('shows which action is in flight and blocks the others', () => {
    render(<SessionControls status="STREAMER_TURN" pending="pause" onAction={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Pausing/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /End session/ })).toBeDisabled()
  })

  it('shows why an action failed', () => {
    render(<SessionControls status="STREAMER_TURN" error="Cannot apply PAUSE to a session in COMPLETED" onAction={vi.fn()} />)
    expect(screen.getByText('That did not work')).toBeInTheDocument()
    expect(screen.getByText('Cannot apply PAUSE to a session in COMPLETED')).toBeInTheDocument()
  })
})
