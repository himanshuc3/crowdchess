import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NEW_SESSION_ID, json, renderWithProviders, stubApi } from '../test/utils'
import { defaultConfig } from './config'
import { SessionCreate } from './SessionCreate'

afterEach(() => vi.unstubAllGlobals())

const config = { ...defaultConfig, streamerLichessUsername: 'magnus_c', roundDurationSeconds: 30 }
const broadcast = { id: 'live1', title: 'Chess vs chat', status: 'active' as const, liveChatId: 'chat-1', scheduledStartTime: null }
const created = json(201, {
  session: { id: NEW_SESSION_ID, status: 'DRAFT', mode: 'DEMOCRACY', settings: { roundDurationSeconds: 30, gracePeriodSeconds: 5, tieBreak: 'RANDOM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50 }, createdAt: '2026-11-07T10:00:00.000Z' },
})
const started = json(200, { session: { id: NEW_SESSION_ID, status: 'CONNECTING_YOUTUBE', mode: 'DEMOCRACY' } })

describe('SessionCreate', () => {
  it('summarises the choices before anything is created', () => {
    const { calls } = stubApi({})
    renderWithProviders(<SessionCreate config={config} broadcast={broadcast} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByText('Democracy')).toBeInTheDocument()
    expect(screen.getByText('Chess vs chat')).toBeInTheDocument()
    expect(screen.getByText('magnus_c', { selector: 'td *, td' })).toBeInTheDocument()
    expect(screen.getByText(/30 s \(\+5 s if nobody answers\)/)).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })

  it('names the chosen mode in the summary', () => {
    stubApi({})
    renderWithProviders(<SessionCreate config={{ ...config, mode: 'BATTLE_ROYALE' }} broadcast={null} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByText('Battle Royale')).toBeInTheDocument()
  })

  it('describes the random pick in the summary of a Chaos session', () => {
    stubApi({})
    const first = renderWithProviders(<SessionCreate config={{ ...config, mode: 'CHAOS' }} broadcast={null} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByText('Every move equally likely')).toBeInTheDocument()
    expect(screen.queryByText('Ties')).toBeNull()
    first.unmount()
    renderWithProviders(<SessionCreate config={{ ...config, mode: 'CHAOS', chaosWeighting: 'WEIGHTED' }} broadcast={null} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByText('Weighted by viewers (capped)')).toBeInTheDocument()
  })

  it('says plainly when there is no broadcast', () => {
    stubApi({})
    renderWithProviders(<SessionCreate config={config} broadcast={null} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByText('None: viewers cannot take part')).toBeInTheDocument()
  })

  it('creates the session with the right request, starts it, and reports the id', async () => {
    const { calls } = stubApi({ 'POST /api/sessions': created, [`POST /api/sessions/${NEW_SESSION_ID}/start`]: started })
    const onDone = vi.fn()
    renderWithProviders(<SessionCreate config={{ ...config, endIfNoProposals: true }} broadcast={broadcast} onBack={vi.fn()} onDone={onDone} />)
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(NEW_SESSION_ID))
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST /api/sessions', `POST /api/sessions/${NEW_SESSION_ID}/start`])
    expect(calls[0].body).toEqual({
      mode: 'DEMOCRACY',
      youtubeBroadcastId: 'live1',
      settings: { roundDurationSeconds: 30, gracePeriodSeconds: 5, tieBreak: 'RANDOM', chaosWeighting: 'UNIFORM', noProposalBehavior: 'ABORT', maxCandidatesPerRound: 50, streamerLichessUsername: 'magnus_c' },
    })
  })

  it('omits the broadcast when none was chosen', async () => {
    const { calls } = stubApi({ 'POST /api/sessions': created, [`POST /api/sessions/${NEW_SESSION_ID}/start`]: started })
    renderWithProviders(<SessionCreate config={config} broadcast={null} onBack={vi.fn()} onDone={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[0].body).not.toHaveProperty('youtubeBroadcastId')
  })

  it('shows the server’s reasons when creation fails, and lets the streamer go back', async () => {
    stubApi({ 'POST /api/sessions': json(400, { message: 'Validation failed', issues: [{ path: 'settings.roundDurationSeconds', message: 'Must be at least 1' }] }) })
    const onDone = vi.fn()
    const onBack = vi.fn()
    renderWithProviders(<SessionCreate config={config} broadcast={null} onBack={onBack} onDone={onDone} />)
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    expect(await screen.findByText('Could not create the session')).toBeInTheDocument()
    expect(screen.getByText(/settings.roundDurationSeconds Must be at least 1/)).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalled()
  })

  it('does not create a second session when starting fails and is retried', async () => {
    let startAttempts = 0
    const { calls } = stubApi({
      'POST /api/sessions': created,
      [`POST /api/sessions/${NEW_SESSION_ID}/start`]: () => (startAttempts++ === 0 ? json(409, { message: 'Cannot apply START' })(null as never) : started(null as never)),
    })
    const onDone = vi.fn()
    renderWithProviders(<SessionCreate config={config} broadcast={null} onBack={vi.fn()} onDone={onDone} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    expect(await screen.findByText('The session was created but could not be started')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled() // a session exists now

    await userEvent.click(screen.getByRole('button', { name: 'Try starting again' }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(NEW_SESSION_ID))
    expect(calls.filter((c) => c.url === '/api/sessions' && c.method === 'POST')).toHaveLength(1)
    expect(calls.filter((c) => c.url.endsWith('/start'))).toHaveLength(2)
  })

  it('disables the button while working so it cannot be double-clicked into two sessions', async () => {
    stubApi({ 'POST /api/sessions': () => new Promise<Response>(() => {}) })
    renderWithProviders(<SessionCreate config={config} broadcast={null} onBack={vi.fn()} onDone={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /create and start/i })).toHaveClass('ant-btn-loading'))
  })
})
