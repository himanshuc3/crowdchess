import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { availableActions, SessionControls } from './SessionControls'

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

describe('SessionControls', () => {
  it('shows the status in words', () => {
    const { rerender } = render(<SessionControls status="STREAMER_TURN" onAction={vi.fn()} />)
    expect(screen.getByTestId('session-status')).toHaveTextContent('Your move')
    rerender(<SessionControls status="AUDIENCE_TURN" onAction={vi.fn()} />)
    expect(screen.getByTestId('session-status')).toHaveTextContent('Viewers are choosing')
    rerender(<SessionControls status="WAITING_FOR_LICHESS_CHALLENGE" onAction={vi.fn()} />)
    expect(screen.getByTestId('session-status')).toHaveTextContent('Waiting for your challenge on Lichess')
  })

  it('offers pause and stop in a running session, resume and stop when paused, nothing when over', () => {
    const { rerender } = render(<SessionControls status="STREAMER_TURN" onAction={vi.fn()} />)
    expect(buttons()).toEqual(['Pause', 'Stop'])
    rerender(<SessionControls status="PAUSED" onAction={vi.fn()} />)
    expect(buttons()).toEqual(['Resume', 'Stop'])
    rerender(<SessionControls status="COMPLETED" onAction={vi.fn()} />)
    expect(buttons()).toEqual([])
    expect(screen.getByText('This session has ended.')).toBeInTheDocument()
  })

  it('asks before pausing, and only pauses on confirmation', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="STREAMER_TURN" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /Pause/ }))
    expect(await screen.findByText('Pause the session?')).toBeInTheDocument()
    expect(onAction).not.toHaveBeenCalled()
  })

  it('stopping needs a confirmation that says what stopping does', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="STREAMER_TURN" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /Stop/ }))
    expect(await screen.findByText('Stop the session?')).toBeInTheDocument()
    expect(screen.getByText(/ends the session and the game on Lichess/)).toBeInTheDocument()
    expect(onAction).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Stop session' }))
    expect(onAction).toHaveBeenCalledWith('stop')
  })

  it('declining the confirmation does nothing', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="STREAMER_TURN" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /Stop/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Keep going' }))
    expect(onAction).not.toHaveBeenCalled()
  })

  it('confirmed pause is sent', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="AUDIENCE_TURN" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /Pause/ }))
    const confirm = (await screen.findAllByRole('button', { name: 'Pause' })).find((b) => b.classList.contains('ant-btn-primary'))!
    await userEvent.click(confirm)
    expect(onAction).toHaveBeenCalledWith('pause')
  })

  it('resumes straight away, without asking', async () => {
    const onAction = vi.fn()
    render(<SessionControls status="PAUSED" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: /Resume/ }))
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
    expect(screen.getByRole('button', { name: /Pause/ })).toHaveClass('ant-btn-loading')
    expect(screen.getByRole('button', { name: /Stop/ })).toBeDisabled()
  })

  it('shows why an action failed', () => {
    render(<SessionControls status="STREAMER_TURN" error="Cannot apply PAUSE to a session in COMPLETED" onAction={vi.fn()} />)
    expect(screen.getByText('That did not work')).toBeInTheDocument()
    expect(screen.getByText('Cannot apply PAUSE to a session in COMPLETED')).toBeInTheDocument()
  })
})
