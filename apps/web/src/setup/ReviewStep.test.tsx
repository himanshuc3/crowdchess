import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Broadcast } from '@crowdchess/contracts'
import { NEW_SESSION_ID, json, renderWithProviders, stubApi } from '../test/utils'
import { defaultConfig, type ModeConfigValues } from './config'
import { ReviewStep } from './ReviewStep'

const CONFIG: ModeConfigValues = { ...defaultConfig, streamerLichessUsername: 'magnus_c', roundDurationSeconds: 30, gracePeriodSeconds: 6 }
const STREAM: Broadcast = { id: 'live1', title: 'Chess vs chat', status: 'active', liveChatId: 'chat-1', scheduledStartTime: null }
const created = json(201, {
  session: { id: NEW_SESSION_ID, status: 'DRAFT', mode: 'DEMOCRACY', settings: { roundDurationSeconds: 30, gracePeriodSeconds: 6, tieBreak: 'RANDOM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50, chaosWeighting: 'UNIFORM' }, createdAt: '2026-11-07T10:00:00.000Z' },
})
const started = json(200, { session: { id: NEW_SESSION_ID, status: 'CONNECTING_YOUTUBE', mode: 'DEMOCRACY' } })

function setup(over: Partial<{ config: ModeConfigValues; broadcast: Broadcast | null }> = {}) {
  const onDone = vi.fn()
  const onBack = vi.fn()
  const onEdit = vi.fn()
  renderWithProviders(<ReviewStep config={over.config ?? CONFIG} broadcast={over.broadcast === undefined ? STREAM : over.broadcast} onBack={onBack} onEdit={onEdit} onDone={onDone} />)
  return { onDone, onBack, onEdit }
}
afterEach(() => vi.unstubAllGlobals())

describe('ReviewStep', () => {
  it('reads the whole setup back before anything is created', () => {
    stubApi({})
    setup()
    expect(screen.getByRole('heading', { name: 'Ready to play' })).toBeInTheDocument()
    const rows = Object.fromEntries(screen.getAllByRole('term').map((t) => [t.textContent, t.nextElementSibling?.textContent]))
    expect(rows).toEqual({
      Stream: 'Chess vs chat',
      'Game mode': 'Democracy',
      'Your Lichess account': 'magnus_c',
      'Voting window': '30 seconds (+6 s if nobody answers)',
      Ties: 'Most viewers wins',
      'If nobody proposes': 'The bot plays its own move',
      'Most different moves': '50',
    })
    expect(screen.getByText(/challenge the CrowdChess bot on Lichess from/)).toHaveTextContent('magnus_c')
  })

  it('describes Chaos by its random pick, and says when the session will end for lack of moves', () => {
    stubApi({})
    setup({ config: { ...CONFIG, mode: 'CHAOS', chaosWeighting: 'WEIGHTED', endIfNoProposals: true } })
    const rows = Object.fromEntries(screen.getAllByRole('term').map((t) => [t.textContent, t.nextElementSibling?.textContent]))
    expect(rows['Game mode']).toBe('Chaos')
    expect(rows['Random pick']).toBe('Weighted random')
    expect(rows['If nobody proposes']).toBe('End the session')
    expect(rows).not.toHaveProperty('Ties')
  })

  it('says plainly when there is no stream', () => {
    stubApi({})
    setup({ broadcast: null })
    expect(screen.getByText('None: viewers cannot take part')).toBeInTheDocument()
  })

  it('creates the session with the stream’s title, starts it, and hands over its id', async () => {
    const api = stubApi({ 'POST /api/sessions': created, [`POST /api/sessions/${NEW_SESSION_ID}/start`]: started })
    const { onDone } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(NEW_SESSION_ID))
    const create = api.calls.find((c) => c.url === '/api/sessions')!
    expect(create.body).toMatchObject({ mode: 'DEMOCRACY', youtubeBroadcastId: 'live1', youtubeBroadcastTitle: 'Chess vs chat' })
    expect(api.calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST /api/sessions', `POST /api/sessions/${NEW_SESSION_ID}/start`])
  })

  it('if starting fails after creating, a retry only starts the existing session and never creates a second', async () => {
    let starts = 0
    const api = stubApi({
      'POST /api/sessions': created,
      [`POST /api/sessions/${NEW_SESSION_ID}/start`]: () => (++starts === 1 ? json(409, { message: 'Cannot START' })() : started()),
    })
    const { onDone, onBack, onEdit } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    expect(await screen.findByText('The session was created but could not be started')).toBeInTheDocument()
    expect(screen.getByText('Cannot START')).toBeInTheDocument()
    // the setup can no longer be edited: it already exists
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Edit settings' })).toBeDisabled()
    expect(onBack).not.toHaveBeenCalled()
    expect(onEdit).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Try starting again' }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(NEW_SESSION_ID))
    expect(api.calls.filter((c) => c.method === 'POST' && c.url === '/api/sessions')).toHaveLength(1)
  })

  it('shows why creating failed, with the server’s field messages, and can try again', async () => {
    let attempts = 0
    stubApi({
      'POST /api/sessions': () => (++attempts === 1 ? json(400, { message: 'Validation failed', issues: [{ path: 'settings.gracePeriodSeconds', message: 'too big' }] })() : created()),
      [`POST /api/sessions/${NEW_SESSION_ID}/start`]: started,
    })
    const { onDone } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    expect(await screen.findByText('Could not create the session')).toBeInTheDocument()
    expect(screen.getByText(/settings.gracePeriodSeconds too big/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled() // nothing exists yet
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('goes back, or back to editing, when asked', async () => {
    stubApi({})
    const { onBack, onEdit } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await userEvent.click(screen.getByRole('button', { name: 'Edit settings' }))
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it('disables the buttons while it is working, so nothing can be sent twice', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    stubApi({ 'POST /api/sessions': async () => (await gate, created()), [`POST /api/sessions/${NEW_SESSION_ID}/start`]: started })
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    expect(await screen.findByRole('button', { name: 'Starting…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled()
    release()
  })
})
