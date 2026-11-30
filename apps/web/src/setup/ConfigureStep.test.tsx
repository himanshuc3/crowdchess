import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { defaultConfig, type ModeConfigValues } from './config'
import { ConfigureStep } from './ConfigureStep'

function setup(initial: Partial<ModeConfigValues> = {}) {
  const onSubmit = vi.fn()
  const onBack = vi.fn()
  render(<ConfigureStep initial={{ ...defaultConfig, ...initial }} onBack={onBack} onSubmit={onSubmit} />)
  return { onSubmit, onBack }
}
const slider = (name: string) => screen.getByRole('slider', { name })
const setSlider = (name: string, value: number) => fireEvent.change(slider(name), { target: { value: String(value) } })
const submitted = (onSubmit: ReturnType<typeof vi.fn>) => onSubmit.mock.calls[0][0] as ModeConfigValues

describe('ConfigureStep', () => {
  it('starts from the defaults: Democracy, and the sliders at the server’s defaults', () => {
    setup()
    expect(screen.getByRole('radio', { name: /^Democracy/ })).toBeChecked()
    expect(screen.getAllByRole('radio').filter((r) => (r as HTMLInputElement).name === 'mode')).toHaveLength(3)
    expect(slider('Voting window')).toHaveValue(String(defaultConfig.roundDurationSeconds))
    expect(slider('Extra time if nobody answers')).toHaveValue(String(defaultConfig.gracePeriodSeconds))
    expect(slider('Most different moves in a round')).toHaveValue(String(defaultConfig.maxCandidatesPerRound))
    expect(screen.getByLabelText('Your Lichess username')).toHaveValue('')
  })

  it('offers only what the server supports: no colour, voter or minimum-vote options', () => {
    setup()
    for (const unsupported of [/You play/, /Members count more/, /Who can vote/, /Minimum votes/]) expect(screen.queryByText(unsupported)).toBeNull()
  })

  it('shows each slider’s value and its ends in seconds', () => {
    setup({ roundDurationSeconds: 30 })
    const voting = slider('Voting window')
    expect(voting).toHaveAttribute('min', '5')
    expect(voting).toHaveAttribute('max', '120')
    expect(screen.getAllByText('30s').length).toBeGreaterThan(0) // the value, and in the turn preview
    setSlider('Voting window', 45)
    expect(screen.getAllByText('45s').length).toBeGreaterThan(0)
  })

  it('submits what was entered, with the username trimmed', async () => {
    const { onSubmit } = setup()
    await userEvent.type(screen.getByLabelText('Your Lichess username'), '  magnus_c ')
    setSlider('Voting window', 45)
    setSlider('Extra time if nobody answers', 8)
    setSlider('Most different moves in a round', 10)
    await userEvent.click(screen.getByRole('radio', { name: 'Pick the one proposed first' }))
    await userEvent.click(screen.getByRole('radio', { name: 'End the session' }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(submitted(onSubmit)).toEqual({
      ...defaultConfig,
      streamerLichessUsername: 'magnus_c',
      roundDurationSeconds: 45,
      gracePeriodSeconds: 8,
      maxCandidatesPerRound: 10,
      tieBreak: 'DETERMINISTIC',
      endIfNoProposals: true,
    })
  })

  it.each([
    ['', 'Enter your Lichess username'],
    ['a', 'Use 2 to 20 letters, digits, underscores or hyphens'],
    ['has space', 'Use 2 to 20 letters, digits, underscores or hyphens'],
    ['x'.repeat(21), 'Use 2 to 20 letters, digits, underscores or hyphens'],
  ])('does not continue with the username %j, and says why', async (name, message) => {
    const { onSubmit } = setup()
    if (name) await userEvent.type(screen.getByLabelText('Your Lichess username'), name)
    expect(screen.queryByRole('alert')).toBeNull() // nothing shouted before the streamer tries to continue
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByLabelText('Your Lichess username')).toHaveAttribute('aria-invalid', 'true')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('moves the voting window to the new mode’s usual length when it was left alone, but not when the streamer chose their own', async () => {
    setup()
    expect(slider('Voting window')).toHaveValue('20')
    await userEvent.click(screen.getByRole('radio', { name: /^Chaos/ }))
    expect(slider('Voting window')).toHaveValue('12') // Chaos is quick
    await userEvent.click(screen.getByRole('radio', { name: /^Democracy/ }))
    expect(slider('Voting window')).toHaveValue('20')
    setSlider('Voting window', 45)
    await userEvent.click(screen.getByRole('radio', { name: /^Battle Royale/ }))
    expect(slider('Voting window')).toHaveValue('45') // their own choice stays
  })

  it('asks how the random pick works in Chaos, and about ties in the other modes', async () => {
    setup()
    expect(screen.getByRole('radio', { name: 'Pick one at random' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /Every proposed move equally likely/ })).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: /^Chaos/ }))
    expect(screen.queryByRole('radio', { name: 'Pick one at random' })).toBeNull()
    expect(screen.getByRole('radio', { name: 'Every proposed move equally likely' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: /Moves with more viewers behind them are likelier/ }))
    expect(screen.getByRole('radio', { name: /Moves with more viewers/ })).toBeChecked()
  })

  it('says what happens when nobody proposes a move, for both choices', async () => {
    setup()
    expect(screen.getByText('CrowdChess plays a move of its own so the game goes on.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: 'End the session' }))
    expect(screen.getByText('The session ends and the game on Lichess is abandoned.')).toBeInTheDocument()
  })

  it('reads the settings back as what will happen on a turn, and updates as they change', async () => {
    setup({ roundDurationSeconds: 30, gracePeriodSeconds: 7 })
    const preview = screen.getByText('How each turn will go').closest('[data-slot="card"]') as HTMLElement
    expect(preview).toHaveTextContent('Chat has 30 seconds to vote')
    expect(preview).toHaveTextContent('7 more seconds are added once')
    expect(preview).toHaveTextContent('CrowdChess plays a move of its own')
    expect(preview).toHaveTextContent('Rule: Most viewers wins')
    await userEvent.click(screen.getByRole('radio', { name: 'End the session' }))
    expect(preview).toHaveTextContent('After that the session ends')
    await userEvent.click(screen.getByRole('radio', { name: /^Chaos/ }))
    expect(preview).toHaveTextContent('Rule: Uniform random')
  })

  it('goes back without submitting', async () => {
    const { onBack, onSubmit } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('warns that the settings cannot be changed once the session starts', () => {
    setup()
    expect(screen.getByText('These settings cannot be changed once the session starts.')).toBeInTheDocument()
  })
})
