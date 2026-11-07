import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../test/utils'
import { defaultConfig, type ModeConfigValues } from './config'
import { ModeConfig } from './ModeConfig'

function setup(initial: ModeConfigValues = defaultConfig) {
  const onSubmit = vi.fn()
  const onBack = vi.fn()
  renderWithProviders(<ModeConfig initial={initial} onSubmit={onSubmit} onBack={onBack} />)
  return { onSubmit, onBack }
}
const username = () => screen.getByLabelText('Your Lichess username')
const round = () => screen.getByLabelText('Round length (seconds)')
const grace = () => screen.getByLabelText('Extra time if nobody answers (seconds)')
const submit = () => userEvent.click(screen.getByRole('button', { name: 'Continue' }))

async function replace(input: HTMLElement, text: string) {
  await userEvent.clear(input)
  if (text) await userEvent.type(input, text)
}

describe('ModeConfig', () => {
  it('starts from the defaults, with Democracy chosen, Battle Royale available and Chaos not yet', () => {
    setup()
    expect(screen.getByRole('radio', { name: /^Democracy/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /^Battle Royale/ })).toBeEnabled()
    expect(screen.getByRole('radio', { name: /^Chaos/ })).toBeDisabled()
    expect(screen.getAllByText('— not available yet')).toHaveLength(1)
    expect(round()).toHaveValue('20')
    expect(grace()).toHaveValue('5')
    expect(screen.getByRole('radio', { name: 'Pick one at random' })).toBeChecked()
    expect(screen.getByRole('switch')).not.toBeChecked()
  })

  it('submits what was entered', async () => {
    const { onSubmit } = setup()
    await userEvent.type(username(), 'magnus_c')
    await replace(round(), '30')
    await replace(grace(), '8')
    await userEvent.click(screen.getByRole('radio', { name: 'Pick the one proposed first' }))
    await userEvent.click(screen.getByRole('switch'))
    await submit()
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      mode: 'DEMOCRACY',
      streamerLichessUsername: 'magnus_c',
      roundDurationSeconds: 30,
      gracePeriodSeconds: 8,
      tieBreak: 'DETERMINISTIC',
      endIfNoProposals: true,
    })
  })

  it('submits Battle Royale when it is chosen', async () => {
    const { onSubmit } = setup()
    await userEvent.click(screen.getByRole('radio', { name: /^Battle Royale/ }))
    await userEvent.type(username(), 'magnus_c')
    await submit()
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ mode: 'BATTLE_ROYALE', streamerLichessUsername: 'magnus_c' })
  })

  describe('validation', () => {
    it('requires the Lichess username', async () => {
      const { onSubmit } = setup()
      await submit()
      expect(await screen.findByText('Enter your Lichess username')).toBeInTheDocument()
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it.each(['a', 'has space', '-leading', 'way-too-long-for-a-lichess-username'])('rejects the username %j', async (name) => {
      const { onSubmit } = setup()
      await userEvent.type(username(), name)
      await submit()
      expect(await screen.findByText('Use 2 to 20 letters, digits, underscores or hyphens')).toBeInTheDocument()
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it.each([['2', 'Between 5 and 120'], ['500', 'Between 5 and 120'], ['0', 'Between 5 and 120']])('rejects a round length of %s', async (value, message) => {
      const { onSubmit } = setup({ ...defaultConfig, streamerLichessUsername: 'magnus_c' })
      await replace(round(), value)
      await submit()
      expect(await screen.findByText(message)).toBeInTheDocument()
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('requires a number for the round length', async () => {
      const { onSubmit } = setup({ ...defaultConfig, streamerLichessUsername: 'magnus_c' })
      await replace(round(), '')
      await submit()
      expect(await screen.findByText('Enter a number of seconds')).toBeInTheDocument()
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('rejects an extra time outside its range', async () => {
      const { onSubmit } = setup({ ...defaultConfig, streamerLichessUsername: 'magnus_c' })
      await replace(grace(), '99')
      await submit()
      expect(await screen.findByText('Between 1 and 30')).toBeInTheDocument()
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('rejects a candidate limit outside its range', async () => {
      const { onSubmit } = setup({ ...defaultConfig, streamerLichessUsername: 'magnus_c' })
      await replace(screen.getByLabelText('Most different moves in a round'), '1')
      await submit()
      expect(await screen.findByText('Between 2 and 100')).toBeInTheDocument()
      expect(onSubmit).not.toHaveBeenCalled()
    })
  })

  it('explains what the "nobody proposes" switch does, in both positions', async () => {
    setup()
    expect(screen.getByText('CrowdChess plays a move of its own so the game goes on.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('switch'))
    expect(screen.getByText('The session ends and the game on Lichess is abandoned.')).toBeInTheDocument()
  })

  it('keeps earlier answers when coming back to the step', () => {
    setup({ ...defaultConfig, streamerLichessUsername: 'magnus_c', roundDurationSeconds: 45 })
    expect(username()).toHaveValue('magnus_c')
    expect(round()).toHaveValue('45')
  })

  it('goes back without submitting', async () => {
    const { onBack, onSubmit } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
