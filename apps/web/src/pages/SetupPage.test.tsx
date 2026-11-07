import { QueryClient } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { FakeSocket, SESSION_ID } from '../test/fakes'
import { BROADCASTS, NEW_SESSION_ID, USER, json, stubApi, type Handler } from '../test/utils'

const SETTINGS = { roundDurationSeconds: 20, gracePeriodSeconds: 5, tieBreak: 'RANDOM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50 }

function routes(overrides: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    'GET /api/auth/me': json(200, { user: USER }),
    'GET /api/youtube/status': json(200, { connected: true, channelId: 'UCabc', channelTitle: 'Ada plays chess' }),
    'GET /api/youtube/broadcasts': json(200, { broadcasts: BROADCASTS }),
    'POST /api/sessions': json(201, { session: { id: NEW_SESSION_ID, status: 'DRAFT', mode: 'DEMOCRACY', settings: SETTINGS, createdAt: '2026-11-07T10:00:00.000Z' } }),
    [`POST /api/sessions/${NEW_SESSION_ID}/start`]: json(200, { session: { id: NEW_SESSION_ID, status: 'CONNECTING_YOUTUBE', mode: 'DEMOCRACY' } }),
    [`GET /api/sessions/${NEW_SESSION_ID}`]: json(200, {
      session: { id: NEW_SESSION_ID, streamerUserId: USER.id, youtubeBroadcastId: 'live1', mode: 'DEMOCRACY', status: 'CONNECTING_YOUTUBE', settings: SETTINGS, createdAt: '2026-11-07T10:00:00.000Z', endedAt: null },
      game: null,
      round: null,
    }),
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

const currentStep = () => document.querySelector('.ant-steps-item-process .ant-steps-item-title')?.textContent
const next = () => userEvent.click(screen.getByRole('button', { name: 'Continue' }))

beforeEach(() => {
  FakeSocket.reset()
  vi.stubGlobal('WebSocket', FakeSocket)
})
afterEach(() => vi.unstubAllGlobals())

describe('the setup flow', () => {
  it('walks Connect → Choose a broadcast → Pick a mode → Start, and lands on the new session’s dashboard', async () => {
    const { calls } = stubApi(routes())
    renderSetup()

    // 1. connect
    expect(await screen.findByTestId('channel')).toHaveTextContent('Ada plays chess')
    expect(currentStep()).toBe('Connect YouTube')
    await next()

    // 2. broadcast
    expect(await screen.findByText('Chess vs chat')).toBeInTheDocument()
    expect(currentStep()).toBe('Choose a broadcast')
    await userEvent.click(screen.getByRole('radio', { name: 'Select Chess vs chat' }))
    await next()

    // 3. mode
    expect(await screen.findByRole('radio', { name: /^Democracy/ })).toBeChecked()
    expect(currentStep()).toBe('Pick a mode')
    await userEvent.type(screen.getByLabelText('Your Lichess username'), 'magnus_c')
    await next()

    // 4. start
    expect(await screen.findByRole('button', { name: 'Create and start' })).toBeInTheDocument()
    expect(currentStep()).toBe('Start')
    expect(screen.getByText('Chess vs chat')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))

    // the new session's dashboard
    expect(await screen.findByRole('heading', { name: 'Live dashboard' })).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/sessions')?.body).toEqual({
      mode: 'DEMOCRACY',
      youtubeBroadcastId: 'live1',
      settings: { ...SETTINGS, streamerLichessUsername: 'magnus_c' },
    })
    expect(calls.some((c) => c.url === `/api/sessions/${NEW_SESSION_ID}/start`)).toBe(true)
    await waitFor(() => expect(FakeSocket.last.sent.length).toBeGreaterThanOrEqual(0))
  })

  it('skips the broadcast step when the streamer continues without YouTube', async () => {
    const { calls } = stubApi(routes({ 'GET /api/youtube/status': json(200, { connected: false, channelId: null, channelTitle: null }) }))
    renderSetup()
    await userEvent.click(await screen.findByRole('button', { name: 'Continue without YouTube chat' }))
    expect(await screen.findByLabelText('Your Lichess username')).toBeInTheDocument()
    expect(currentStep()).toBe('Pick a mode')
    expect(calls.some((c) => c.url.includes('/broadcasts'))).toBe(false)

    await userEvent.type(screen.getByLabelText('Your Lichess username'), 'magnus_c')
    await next()
    expect(screen.getByText('None: viewers cannot take part')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
    await screen.findByRole('heading', { name: 'Live dashboard' })
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/sessions')?.body).not.toHaveProperty('youtubeBroadcastId')
  })

  it('remembers choices when stepping back', async () => {
    stubApi(routes())
    renderSetup()
    await screen.findByTestId('channel')
    await next() // from connect
    await userEvent.click(await screen.findByRole('radio', { name: 'Select Tomorrow’s stream' }))
    await next()
    await userEvent.type(await screen.findByLabelText('Your Lichess username'), 'magnus_c')
    const round = screen.getByLabelText('Round length (seconds)')
    await userEvent.clear(round)
    await userEvent.type(round, '45')
    await next()
    await screen.findByRole('button', { name: 'Create and start' })

    await userEvent.click(screen.getByRole('button', { name: 'Back' })) // → mode
    expect(await screen.findByLabelText('Your Lichess username')).toHaveValue('magnus_c')
    expect(screen.getByLabelText('Round length (seconds)')).toHaveValue('45')
    await userEvent.click(screen.getByRole('button', { name: 'Back' })) // → broadcast
    expect(await screen.findByRole('radio', { name: 'Select Tomorrow’s stream' })).toBeChecked()
  })

  it('does not move on from the mode step until it is valid', async () => {
    stubApi(routes({ 'GET /api/youtube/status': json(200, { connected: false, channelId: null, channelTitle: null }) }))
    renderSetup()
    await userEvent.click(await screen.findByRole('button', { name: 'Continue without YouTube chat' }))
    await next()
    expect(await screen.findByText('Enter your Lichess username')).toBeInTheDocument()
    expect(currentStep()).toBe('Pick a mode')
  })

  it('tells a signed-out visitor to sign in', async () => {
    stubApi(routes({ 'GET /api/auth/me': json(401, { message: 'Authentication required' }) }))
    renderSetup()
    expect(await screen.findByText('You are not signed in')).toBeInTheDocument()
  })

  it('still lets the streamer open an existing session by id', async () => {
    stubApi(routes({ [`GET /api/sessions/${SESSION_ID}`]: json(404, { message: 'Session not found' }) }))
    renderSetup()
    await userEvent.type(await screen.findByLabelText('Session id'), SESSION_ID)
    await userEvent.click(screen.getByRole('button', { name: 'Open dashboard' }))
    expect(await screen.findByText('Session not found')).toBeInTheDocument()
  })
})
