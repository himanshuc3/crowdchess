import { QueryClient } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { FakeSocket } from '../test/fakes'
import { BROADCASTS, NEW_SESSION_ID, USER, json, stubApi, type Handler } from '../test/utils'

const SETTINGS = { roundDurationSeconds: 20, gracePeriodSeconds: 5, tieBreak: 'RANDOM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50, chaosWeighting: 'UNIFORM' }
const SESSION_ROW = {
  id: NEW_SESSION_ID,
  streamerUserId: USER.id,
  youtubeBroadcastId: 'live1',
  youtubeBroadcastTitle: 'Chess vs chat',
  mode: 'DEMOCRACY',
  status: 'CONNECTING_YOUTUBE',
  settings: SETTINGS,
  createdAt: '2026-11-07T10:00:00.000Z',
  startedAt: '2026-11-07T10:00:05.000Z',
  endedAt: null,
}

function routes(overrides: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    'GET /api/auth/me': json(200, { user: USER }),
    'GET /api/youtube/status': json(200, { connected: true, channelId: 'UCabc', channelTitle: 'Ada plays chess' }),
    'GET /api/youtube/broadcasts': json(200, { broadcasts: BROADCASTS }),
    'POST /api/sessions': json(201, { session: { id: NEW_SESSION_ID, status: 'DRAFT', mode: 'DEMOCRACY', settings: SETTINGS, createdAt: '2026-11-07T10:00:00.000Z' } }),
    [`POST /api/sessions/${NEW_SESSION_ID}/start`]: json(200, { session: { id: NEW_SESSION_ID, status: 'CONNECTING_YOUTUBE', mode: 'DEMOCRACY' } }),
    [`GET /api/sessions/${NEW_SESSION_ID}`]: json(200, { session: SESSION_ROW, game: null, round: null, leaderboard: [] }),
    'GET /api/lichess/bot': json(200, { username: 'crowdchess_bot' }),
    ...overrides,
  }
}

function renderSetup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <MemoryRouter initialEntries={['/setup']}>
      <App queryClient={queryClient} />
    </MemoryRouter>,
  )
}

/** The step the stepper marks as current. */
const currentStep = () => within(screen.getByRole('list', { name: 'Progress' })).getByRole('listitem', { current: 'step' }).textContent
const pick = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))
const slider = (name: string) => screen.getByRole('slider', { name })
const setSlider = (name: string, value: number) => fireEvent.change(slider(name), { target: { value: String(value) } })

beforeEach(() => {
  FakeSocket.reset()
  vi.stubGlobal('WebSocket', FakeSocket)
})
afterEach(() => vi.unstubAllGlobals())

describe('the setup flow', () => {
  it('walks Connect stream → Configure → Start, and lands on the new session’s dashboard', async () => {
    const { calls } = stubApi(routes())
    renderSetup()

    // 1. connect: the streams on the channel, the connection checks
    expect(await screen.findByRole('heading', { level: 1, name: 'Start a new session' })).toBeInTheDocument()
    expect(currentStep()).toContain('Connect stream')
    expect(await screen.findByText('Choose the stream to play on')).toBeInTheDocument()
    expect(await screen.findByText('Chess vs chat')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue to configure' })).toBeDisabled() // nothing chosen yet
    await userEvent.click(screen.getByRole('radio', { name: 'Select Chess vs chat' }))
    await pick('Continue to configure')

    // 2. configure
    expect(await screen.findByRole('radio', { name: /^Democracy/ })).toBeChecked()
    expect(currentStep()).toContain('Configure')
    await userEvent.type(screen.getByLabelText('Your Lichess username'), 'magnus_c')
    await pick('Continue')

    // 3. start
    expect(await screen.findByRole('button', { name: 'Create and start' })).toBeInTheDocument()
    expect(currentStep()).toContain('Start')
    expect(screen.getByText('Chess vs chat')).toBeInTheDocument()
    expect(screen.getAllByText('magnus_c')).toHaveLength(2) // in the summary, and in the reminder to challenge from it
    await pick('Create and start')

    // the new session's dashboard, titled by its stream
    expect(await screen.findByRole('heading', { level: 1, name: 'Chess vs chat' })).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/sessions')?.body).toEqual({
      mode: 'DEMOCRACY',
      youtubeBroadcastId: 'live1',
      youtubeBroadcastTitle: 'Chess vs chat',
      settings: { ...SETTINGS, streamerLichessUsername: 'magnus_c' },
    })
    expect(calls.some((c) => c.url === `/api/sessions/${NEW_SESSION_ID}/start`)).toBe(true)
  })

  it('continues without a stream when the streamer chooses to: no stream is sent, and the review says so', async () => {
    const { calls } = stubApi(routes({ 'GET /api/youtube/status': json(200, { connected: false, channelId: null, channelTitle: null }) }))
    renderSetup()
    await userEvent.click(await screen.findByRole('button', { name: 'Continue without a stream' }))
    expect(await screen.findByLabelText('Your Lichess username')).toBeInTheDocument()
    expect(currentStep()).toContain('Configure')
    expect(calls.some((c) => c.url.includes('/broadcasts'))).toBe(false)

    await userEvent.type(screen.getByLabelText('Your Lichess username'), 'magnus_c')
    await pick('Continue')
    expect(await screen.findByText('None: viewers cannot take part')).toBeInTheDocument()
    await pick('Create and start')
    await screen.findByRole('heading', { level: 1 })
    const body = calls.find((c) => c.method === 'POST' && c.url === '/api/sessions')?.body as Record<string, unknown>
    expect(body).not.toHaveProperty('youtubeBroadcastId')
    expect(body).not.toHaveProperty('youtubeBroadcastTitle')
  })

  it('remembers choices when stepping back and editing', async () => {
    stubApi(routes())
    renderSetup()
    await userEvent.click(await screen.findByRole('radio', { name: 'Select Tomorrow’s stream' }))
    await pick('Continue to configure')
    await userEvent.type(await screen.findByLabelText('Your Lichess username'), 'magnus_c')
    setSlider('Voting window', 45)
    await pick('Continue')
    await screen.findByRole('button', { name: 'Create and start' })

    await pick('Edit settings') // → configure, with what was entered
    expect(await screen.findByLabelText('Your Lichess username')).toHaveValue('magnus_c')
    expect(slider('Voting window')).toHaveValue('45')
    await pick('Back') // → stream, still chosen
    expect(await screen.findByRole('radio', { name: 'Select Tomorrow’s stream' })).toBeChecked()
  })

  it('does not move on from configuring until the username is valid, and says what is wrong', async () => {
    stubApi(routes({ 'GET /api/youtube/status': json(200, { connected: false, channelId: null, channelTitle: null }) }))
    renderSetup()
    await userEvent.click(await screen.findByRole('button', { name: 'Continue without a stream' }))
    await pick('Continue')
    expect(await screen.findByText('Enter your Lichess username')).toBeInTheDocument()
    expect(currentStep()).toContain('Configure')

    await userEvent.type(screen.getByLabelText('Your Lichess username'), 'not valid!')
    expect(await screen.findByText('Use 2 to 20 letters, digits, underscores or hyphens')).toBeInTheDocument()
    await pick('Continue')
    expect(currentStep()).toContain('Configure')
  })

  it('shows what failed when the session cannot be created, and lets the streamer fix it and try again', async () => {
    let attempts = 0
    stubApi(
      routes({
        'GET /api/youtube/status': json(200, { connected: false, channelId: null, channelTitle: null }),
        'POST /api/sessions': () => (++attempts === 1 ? json(400, { message: 'Validation failed', issues: [{ path: 'settings.roundDurationSeconds', message: 'too small' }] })() : json(201, { session: { id: NEW_SESSION_ID } })()),
      }),
    )
    renderSetup()
    await userEvent.click(await screen.findByRole('button', { name: 'Continue without a stream' }))
    await userEvent.type(await screen.findByLabelText('Your Lichess username'), 'magnus_c')
    await pick('Continue')
    await pick('Create and start')
    expect(await screen.findByText('Could not create the session')).toBeInTheDocument()
    expect(screen.getByText(/settings.roundDurationSeconds too small/)).toBeInTheDocument()
    await pick('Create and start') // nothing was created, so it creates again
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(attempts).toBe(2)
  })
})
