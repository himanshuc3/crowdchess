import { QueryClient } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { FakeSocket, SESSION_ID, USER_ID, sessionUpdated } from './test/fakes'

const SESSION = {
  id: SESSION_ID,
  streamerUserId: USER_ID,
  youtubeBroadcastId: null,
  mode: 'DEMOCRACY',
  status: 'STREAMER_TURN',
  settings: { roundDurationSeconds: 20, gracePeriodSeconds: 5, tieBreak: 'RANDOM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50 },
  createdAt: '2026-11-07T10:00:00.000Z',
  endedAt: null,
}
const GAME = { id: '550e8400-e29b-41d4-a716-446655440010', platformGameId: 'abc12345', botColor: 'black', currentFen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', status: 'ACTIVE' }

type Routes = Record<string, () => Response>
let routes: Routes
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status })

function renderApp(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App queryClient={queryClient} />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  FakeSocket.reset()
  window.localStorage.clear()
  vi.stubGlobal('WebSocket', FakeSocket)
  routes = {
    'GET /api/auth/me': json(200, { user: { id: USER_ID, displayName: 'Ada' } }),
    [`GET /api/sessions/${SESSION_ID}`]: json(200, { session: SESSION, game: GAME, round: null }),
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const handler = routes[`${init?.method ?? 'GET'} ${url}`]
      return handler ? handler() : new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
    }),
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('layout and routing', () => {
  it('shows the home page at the root, outside the app frame', async () => {
    renderApp('/')
    expect(await screen.findByRole('heading', { level: 1, name: 'Let your chat make the moves.' })).toBeInTheDocument()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('frames every page with the brand, the account, and the navigation', async () => {
    renderApp('/setup')
    expect(screen.getByRole('link', { name: 'CrowdChess home' })).toBeInTheDocument()
    expect(await screen.findByTestId('account')).toHaveTextContent('Ada')
    const nav = screen.getByRole('menu')
    expect(within(nav).getByText('Set up a session')).toBeInTheDocument()
    expect(within(nav).getByText('Live dashboard')).toBeInTheDocument()
  })

  it('shows a not-found page for an unknown address', async () => {
    renderApp('/nowhere')
    expect(await screen.findByText('Page not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /go to setup/i })).toHaveAttribute('href', '/setup')
  })

  it('offers a development sign-in when nobody is signed in', async () => {
    routes['GET /api/auth/me'] = json(401, { message: 'Authentication required' })
    routes['POST /api/auth/dev-login'] = json(200, { token: 't', user: { id: USER_ID, displayName: 'Streamer' } })
    renderApp('/setup')
    await userEvent.click(await screen.findByRole('button', { name: /sign in \(development\)/i }))
    expect(await screen.findByTestId('account')).toHaveTextContent('Streamer')
  })

  it('after signing in, things that failed while signed out are asked again (the YouTube status on the setup page)', async () => {
    let signedIn = false
    routes['GET /api/auth/me'] = () => (signedIn ? json(200, { user: { id: USER_ID, displayName: 'Streamer' } })() : json(401, { message: 'Authentication required' })())
    routes['GET /api/youtube/status'] = () => (signedIn ? json(200, { connected: true, channelId: 'UCabc', channelTitle: 'Ada plays chess' })() : json(401, { message: 'Authentication required' })())
    routes['POST /api/auth/dev-login'] = () => {
      signedIn = true
      return json(200, { token: 't', user: { id: USER_ID, displayName: 'Streamer' } })()
    }
    renderApp('/setup')
    expect(await screen.findByText('Could not check your YouTube connection')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /sign in \(development\)/i }))
    expect(await screen.findByTestId('channel')).toHaveTextContent('Ada plays chess')
    expect(screen.queryByText('Could not check your YouTube connection')).toBeNull()
  })

  it('opens a dashboard from a session id, and rejects text that is not one', async () => {
    renderApp('/setup')
    const input = screen.getByLabelText('Session id')
    await userEvent.type(input, 'not-an-id')
    await userEvent.click(screen.getByRole('button', { name: 'Open dashboard' }))
    expect(await screen.findByText('That is not a session id')).toBeInTheDocument()

    await userEvent.clear(input)
    await userEvent.type(input, SESSION_ID)
    await userEvent.click(screen.getByRole('button', { name: 'Open dashboard' }))
    expect(await screen.findByRole('heading', { name: 'Live dashboard' })).toBeInTheDocument()
  })

  it('remembers the last dashboard so the side menu can return to it', async () => {
    const { unmount } = renderApp(`/dashboard/${SESSION_ID}`)
    await screen.findByRole('heading', { name: 'Live dashboard' })
    await waitFor(() => expect(window.localStorage.getItem('crowdchess.lastSessionId')).toBe(SESSION_ID))
    unmount()
    renderApp('/setup')
    expect(screen.getByText('Live dashboard').closest('li')).not.toHaveClass('ant-menu-item-disabled')
  })

  it('keeps the dashboard link disabled until a session has been opened', async () => {
    renderApp('/setup')
    expect(screen.getByText('Live dashboard').closest('li')).toHaveClass('ant-menu-item-disabled')
  })
})

describe('dashboard page', () => {
  it('shows the session and game it loaded', async () => {
    renderApp(`/dashboard/${SESSION_ID}`)
    expect(await screen.findByTestId('session-status')).toHaveTextContent('Your move')
    expect(screen.getByRole('img', { name: /Chess board/ })).toHaveAttribute('data-fen', GAME.currentFen)
    expect(screen.getByText('democracy mode')).toBeInTheDocument()
  })

  it('subscribes to the session and shows live status as the connection comes up', async () => {
    renderApp(`/dashboard/${SESSION_ID}`)
    await screen.findByTestId('session-status')
    expect(screen.getByTestId('connection-badge')).toHaveAttribute('data-state', 'connecting')
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.subscribed(SESSION_ID)
    })
    expect(screen.getByTestId('connection-badge')).toHaveAttribute('data-state', 'open')
    expect(screen.getByText('Live')).toBeInTheDocument()
    expect(JSON.parse(FakeSocket.last.sent[0])).toEqual({ event: 'subscribe', data: { sessionId: SESSION_ID } })
    expect(FakeSocket.last.url).toBe(`ws://${window.location.host}/ws`)
  })

  it('updates the status when the server pushes a session.updated event', async () => {
    renderApp(`/dashboard/${SESSION_ID}`)
    await screen.findByTestId('session-status')
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.subscribed(SESSION_ID)
      FakeSocket.last.message(sessionUpdated('AUDIENCE_TURN'))
    })
    expect(screen.getByTestId('session-status')).toHaveTextContent('Viewers are choosing')
  })

  it('says when updates have stopped because the user was signed out', async () => {
    renderApp(`/dashboard/${SESSION_ID}`)
    await screen.findByTestId('session-status')
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.drop(4401)
    })
    expect(await screen.findByText('Live updates stopped')).toBeInTheDocument()
    expect(screen.getByTestId('connection-badge')).toHaveAttribute('data-state', 'unauthorized')
  })

  it('says the session was not found, without showing a broken page', async () => {
    routes[`GET /api/sessions/${SESSION_ID}`] = json(404, { message: 'Session not found' })
    renderApp(`/dashboard/${SESSION_ID}`)
    expect(await screen.findByText('Session not found')).toBeInTheDocument()
  })

  it('says the user is signed out when the API answers 401', async () => {
    routes[`GET /api/sessions/${SESSION_ID}`] = json(401, { message: 'Authentication required' })
    renderApp(`/dashboard/${SESSION_ID}`)
    expect(await screen.findByText('You are signed out')).toBeInTheDocument()
  })

  it('explains an empty game and round instead of leaving blanks', async () => {
    routes[`GET /api/sessions/${SESSION_ID}`] = json(200, { session: { ...SESSION, status: 'WAITING_FOR_LICHESS_CHALLENGE' }, game: null, round: null })
    renderApp(`/dashboard/${SESSION_ID}`)
    expect(await screen.findByText(/appears when the game starts/)).toBeInTheDocument()
    expect(screen.getByText('No round yet')).toBeInTheDocument()
    expect(screen.getByText('No moves yet.')).toBeInTheDocument()
  })

  it('disconnects when leaving the page', async () => {
    const { unmount } = renderApp(`/dashboard/${SESSION_ID}`)
    await screen.findByTestId('session-status')
    const socket = FakeSocket.last
    unmount()
    expect(socket.closed).toBe(true)
  })
})
