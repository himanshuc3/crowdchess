import { QueryClient } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { USER_ID } from '../test/fakes'

const LIVE_ID = '550e8400-e29b-41d4-a716-446655440001'
const OLD_ID = '550e8400-e29b-41d4-a716-446655440002'
const FAILED_ID = '550e8400-e29b-41d4-a716-446655440003'
const SETTINGS = { roundDurationSeconds: 30, gracePeriodSeconds: 5, tieBreak: 'RANDOM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50, chaosWeighting: 'UNIFORM' }
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const row = (id: string, mode: string, status: string, startMin: number, endMin: number | null) => ({
  id,
  streamerUserId: USER_ID,
  youtubeBroadcastId: null,
  youtubeBroadcastTitle: null,
  mode,
  status,
  settings: SETTINGS,
  createdAt: ago(startMin),
  startedAt: null,
  endedAt: endMin === null ? null : ago(endMin),
})

const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status })
let routes: Record<string, () => Response>

function renderAt(path = '/sessions') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App queryClient={queryClient} />
    </MemoryRouter>,
  )
}

const detail = (over: Record<string, unknown> = {}) =>
  json(200, {
    session: row(LIVE_ID, 'DEMOCRACY', 'AUDIENCE_TURN', 42, null),
    game: { id: '550e8400-e29b-41d4-a716-446655440010', platformGameId: 'abc12345', botColor: 'black', currentFen: 'x', status: 'ACTIVE', moveList: ['e4', 'e5', 'Nf3', 'Nc6'] },
    round: { id: '550e8400-e29b-41d4-a716-446655440020', ply: 5, mode: 'DEMOCRACY', status: 'OPEN', opensAt: ago(0), closesAt: ago(-1), selectedMove: null, extended: false, candidates: [], totalSubmissions: 287 },
    leaderboard: [],
    ...over,
  })

beforeEach(() => {
  window.localStorage.clear()
  routes = { 'GET /api/auth/me': json(200, { user: { id: USER_ID, displayName: 'Ada', lichessUsername: null } }) }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const handler = routes[`${init?.method ?? 'GET'} ${url}`]
      return handler ? handler() : new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('your sessions', () => {
  it('shows the running session with what is happening in it, and a way into its dashboard', async () => {
    routes['GET /api/sessions'] = json(200, { sessions: [row(LIVE_ID, 'DEMOCRACY', 'AUDIENCE_TURN', 42, null), row(OLD_ID, 'CHAOS', 'COMPLETED', 3000, 2958)] })
    routes[`GET /api/sessions/${LIVE_ID}`] = detail()
    renderAt()

    expect(await screen.findByRole('heading', { level: 1, name: 'Your sessions' })).toBeInTheDocument()
    const live = await screen.findByTestId('live-session')
    expect(within(live).getByRole('heading', { name: 'Democracy session' })).toBeInTheDocument()
    expect(within(live).getByText('Viewers are choosing')).toBeInTheDocument()
    expect(within(live).getByText('Created 42 min ago')).toBeInTheDocument()
    // from the session itself: the streamer plays the side the bot does not, 4 moves played so the third full move is next
    expect(await within(live).findByText('White')).toBeInTheDocument()
    expect(within(live).getByText(/Move 3 · Chat is voting/)).toBeInTheDocument()
    expect(within(live).getByText('287 votes this turn')).toBeInTheDocument()
    expect(within(live).getByRole('link', { name: 'Open session' })).toHaveAttribute('href', `/dashboard/${LIVE_ID}`)
  })

  it('lists past sessions with when, how long and how they ended, each linking to its dashboard', async () => {
    routes['GET /api/sessions'] = json(200, {
      sessions: [row(LIVE_ID, 'AUDIENCE_TURN', 'AUDIENCE_TURN', 10, null), row(OLD_ID, 'CHAOS', 'COMPLETED', 3000, 2958), row(FAILED_ID, 'BATTLE_ROYALE', 'FAILED', 9000, 8990)].map((s) => ({ ...s, mode: s.mode === 'AUDIENCE_TURN' ? 'DEMOCRACY' : s.mode })),
    })
    routes[`GET /api/sessions/${LIVE_ID}`] = json(404, { message: 'gone' })
    renderAt()

    const past = within(await screen.findByRole('region', { name: 'Past sessions' }))
    const items = past.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText('Chaos session')).toBeInTheDocument()
    expect(within(items[0]).getByText('42 min')).toBeInTheDocument()
    expect(within(items[0]).getByText('Game over')).toBeInTheDocument()
    expect(within(items[0]).getByRole('link')).toHaveAttribute('href', `/dashboard/${OLD_ID}`)
    expect(within(items[1]).getByText('Battle Royale session')).toBeInTheDocument()
    expect(within(items[1]).getByText('Failed')).toBeInTheDocument()
  })

  it('survives the running session’s details failing to load: the card still shows and opens', async () => {
    routes['GET /api/sessions'] = json(200, { sessions: [row(LIVE_ID, 'DEMOCRACY', 'WAITING_FOR_LICHESS_CHALLENGE', 2, null)] })
    routes[`GET /api/sessions/${LIVE_ID}`] = json(500, { message: 'boom' })
    renderAt()
    const live = await screen.findByTestId('live-session')
    expect(within(live).getByText('Waiting for your challenge on Lichess')).toBeInTheDocument()
    expect(within(live).queryByText(/You play/)).not.toBeInTheDocument()
    expect(within(live).getByRole('link', { name: 'Open session' })).toBeInTheDocument()
  })

  it('invites the first session when there are none', async () => {
    routes['GET /api/sessions'] = json(200, { sessions: [] })
    renderAt()
    const empty = await screen.findByTestId('no-session')
    expect(within(empty).getByText('Start your first game with your chat')).toBeInTheDocument()
    expect(within(empty).getByRole('link', { name: 'Start a new session' })).toHaveAttribute('href', '/setup')
    expect(screen.queryByRole('region', { name: 'Past sessions' })).not.toBeInTheDocument()
  })

  it('offers another session when nothing is running but there is history', async () => {
    routes['GET /api/sessions'] = json(200, { sessions: [row(OLD_ID, 'DEMOCRACY', 'ABORTED', 500, 490)] })
    renderAt()
    expect(await screen.findByTestId('no-session')).toHaveTextContent('Start another game with your chat')
    expect(screen.getByRole('link', { name: 'Start a new session' })).toHaveAttribute('href', '/setup')
    expect(within(screen.getByRole('region', { name: 'Past sessions' })).getByText('Stopped')).toBeInTheDocument()
  })

  it('says so when the sessions cannot be loaded', async () => {
    routes['GET /api/sessions'] = json(500, { message: 'The database is down' })
    renderAt()
    expect(await screen.findByText('Could not load your sessions')).toBeInTheDocument()
    expect(screen.getByText('The database is down')).toBeInTheDocument()
  })

  it('opens a session’s dashboard from the list', async () => {
    routes['GET /api/sessions'] = json(200, { sessions: [row(OLD_ID, 'DEMOCRACY', 'COMPLETED', 500, 450)] })
    routes[`GET /api/sessions/${OLD_ID}`] = json(404, { message: 'not found' })
    renderAt()
    await userEvent.click(await screen.findByRole('link', { name: /Democracy session/ }))
    expect(await screen.findByText('Session not found')).toBeInTheDocument()
  })
})
