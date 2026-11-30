import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { WSEvent } from '@crowdchess/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSocket } from '../test/fakes'
import { json, renderWithProviders, stubApi } from '../test/utils'
import { AFTER_E4, AFTER_E4_E5, events, SESSION_ID, sessionResponse, START_FEN } from './fixtures'
import { LiveDashboard } from './LiveDashboard'

const NOW = new Date('2026-11-07T12:00:00.000Z')
const inSeconds = (n: number) => new Date(NOW.getTime() + n * 1000).toISOString()

beforeEach(() => {
  FakeSocket.reset()
  vi.stubGlobal('WebSocket', FakeSocket)
})
afterEach(() => vi.unstubAllGlobals())

function show(data = sessionResponse()) {
  const api = stubApi({})
  const view = renderWithProviders(<LiveDashboard data={data} animateBoard={false} />)
  return { ...view, ...api }
}
/** The server connects the socket and sends events. */
function push(...evs: WSEvent[]) {
  act(() => {
    FakeSocket.last.open()
    FakeSocket.last.subscribed(SESSION_ID)
    for (const e of evs) FakeSocket.last.message(e)
  })
}
const pieceOn = (square: string) => document.querySelector(`[data-square="${square}"] [data-piece]`)?.getAttribute('data-piece') ?? null
const status = () => screen.getByTestId('session-status')
/** The proposed moves in the round panel (not the move history). */
const candidateRows = () => within(screen.getByTestId('round-panel')).getAllByRole('listitem')

describe('LiveDashboard: what it shows on arrival', () => {
  it('shows the session, the position, and sensible empty states', () => {
    show(sessionResponse({ status: 'STREAMER_TURN' }))
    expect(status()).toHaveTextContent('Your move')
    expect(pieceOn('e2')).toBe('wP')
    expect(screen.getByText('No moves yet.')).toBeInTheDocument()
    expect(screen.getByText('No round yet')).toBeInTheDocument()
    expect(screen.getByText('No proposals to show.')).toBeInTheDocument()
    expect(screen.getByText(/Viewers play from the YouTube chat/)).toBeInTheDocument()
    expect(screen.getByText('democracy mode')).toBeInTheDocument()
  })

  it('explains what is missing before a game exists', () => {
    show(sessionResponse({ status: 'DRAFT', game: null }))
    expect(screen.getByText(/appears when the game starts/)).toBeInTheDocument()
    expect(status()).toHaveTextContent('Not started')
  })

  it('while waiting for the game, says how to start it: challenge the bot, with a link when the bot is known', async () => {
    const api = stubApi({ 'GET /api/lichess/bot': json(200, { username: 'crowdchess_bot' }) })
    const view = renderWithProviders(<LiveDashboard data={sessionResponse({ status: 'WAITING_FOR_LICHESS_CHALLENGE', game: null })} animateBoard={false} />)
    const card = await screen.findByTestId('challenge-card')
    expect(status()).toHaveTextContent('Waiting for your challenge on Lichess')
    const link = await within(card).findByRole('link', { name: 'Challenge crowdchess_bot on Lichess' })
    expect(link).toHaveAttribute('href', 'https://lichess.org/?user=crowdchess_bot#friend')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noreferrer'))
    expect(api.calls.some((c) => c.url === '/api/lichess/bot')).toBe(true)
    view.unmount()
  })

  it('still explains the challenge when the bot’s name cannot be looked up, just without a link', async () => {
    stubApi({ 'GET /api/lichess/bot': json(200, { username: null }) })
    renderWithProviders(<LiveDashboard data={sessionResponse({ status: 'WAITING_FOR_LICHESS_CHALLENGE', game: null })} animateBoard={false} />)
    const card = await screen.findByTestId('challenge-card')
    expect(card).toHaveTextContent('challenge the CrowdChess bot')
    expect(within(card).queryByRole('link')).toBeNull()
  })

  it('goes away once the game exists', async () => {
    stubApi({ 'GET /api/lichess/bot': json(200, { username: 'crowdchess_bot' }) })
    renderWithProviders(<LiveDashboard data={sessionResponse({ status: 'WAITING_FOR_LICHESS_CHALLENGE', game: null })} animateBoard={false} />)
    await screen.findByTestId('challenge-card')
    push(events.sessionUpdated('STREAMER_TURN'), events.gameState(START_FEN, [], 'white'))
    expect(screen.queryByTestId('challenge-card')).toBeNull()
  })

  it('shows the stream’s title as the heading when there is one, and a running clock once started', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
    const data = sessionResponse()
    data.session.youtubeBroadcastTitle = 'Chess with chat \u2014 Sunday night'
    data.session.startedAt = new Date(NOW.getTime() - (42 * 60 + 18) * 1000).toISOString()
    show(data)
    expect(screen.getByRole('heading', { level: 1, name: 'Chess with chat \u2014 Sunday night' })).toBeInTheDocument()
    expect(screen.getByText('Session running 42:18')).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(2_000))
    expect(screen.getByText('Session running 42:20')).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('keeps the plain heading and no clock for a session without a title or start time', () => {
    show()
    expect(screen.getByRole('heading', { level: 1, name: 'Live dashboard' })).toBeInTheDocument()
    expect(screen.queryByText(/Session running/)).toBeNull()
  })

  it('stops the clock when the session has ended', () => {
    const data = sessionResponse({ status: 'COMPLETED' })
    data.session.startedAt = new Date(Date.now() - 600_000).toISOString()
    show(data)
    expect(screen.queryByText(/Session running/)).toBeNull()
  })

  it('draws the board from the streamer’s side: the opposite of the bot’s colour', () => {
    show(sessionResponse({ game: { id: 'g', platformGameId: 'x', botColor: 'white', currentFen: START_FEN, status: 'ACTIVE', moveList: [] } }))
    expect(screen.getByRole('img', { name: /black at the bottom/ })).toBeInTheDocument()
  })

  it('connects to the session’s feed and shows when it is live', () => {
    show()
    expect(FakeSocket.last.url).toBe(`ws://${window.location.host}/ws`)
    expect(screen.getByTestId('connection-badge')).toHaveAttribute('data-state', 'connecting')
    push()
    expect(screen.getByTestId('connection-badge')).toHaveAttribute('data-state', 'open')
    expect(JSON.parse(FakeSocket.last.sent[0]).data.sessionId).toBe(SESSION_ID)
  })
})

describe('LiveDashboard: real-time updates', () => {
  it('moves the pieces and fills in the move list when game.state arrives', () => {
    show()
    push(events.gameState(AFTER_E4, ['e4'], 'black'))
    expect(pieceOn('e4')).toBe('wP')
    expect(pieceOn('e2')).toBeNull()
    expect(screen.getByTestId('last-move')).toHaveTextContent('e4')
    expect(screen.getByText('Viewers to move')).toBeInTheDocument()

    push(events.gameState(AFTER_E4_E5, ['e4', 'e5'], 'white'))
    expect(pieceOn('e5')).toBe('bP')
    expect(screen.getByTestId('last-move')).toHaveTextContent('e5')
    expect(screen.getByText('You to move')).toBeInTheDocument()
  })

  it('updates the status as the session moves along', () => {
    show()
    push(events.sessionUpdated('AUDIENCE_TURN'))
    expect(status()).toHaveTextContent('Viewers are choosing')
    push(events.sessionUpdated('STREAMER_TURN'))
    expect(status()).toHaveTextContent('Your move')
  })

  it('runs a whole round: open, proposals arrive and shift, extension, close, move chosen, move confirmed', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(NOW)
    show()
    push(events.sessionUpdated('AUDIENCE_TURN'), events.gameState(AFTER_E4, ['e4'], 'black'))

    act(() => FakeSocket.last.message(events.roundOpened(inSeconds(20))))
    expect(screen.getByText('0:20')).toBeInTheDocument()
    expect(screen.getByText('No proposals yet. Viewers can suggest a move in the chat.')).toBeInTheDocument()

    act(() => FakeSocket.last.message(events.roundUpdated()))
    const rows = candidateRows()
    expect(rows).toHaveLength(3)
    expect(within(rows[1]).getByText('Nf6')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Leading')).toBeInTheDocument()

    act(() => void vi.advanceTimersByTime(5_000))
    expect(screen.getByText('0:15')).toBeInTheDocument()

    act(() => FakeSocket.last.message(events.roundExtended(inSeconds(30))))
    expect(screen.getByText('Extra time: nobody has proposed a move')).toBeInTheDocument()

    act(() => {
      FakeSocket.last.message(events.roundClosed('CLOSED'))
      FakeSocket.last.message(events.roundClosed('SUBMITTING', 'g8f6', 'Nf6'))
    })
    expect(screen.getByText('Round closed')).toBeInTheDocument()
    expect(within(candidateRows()[1]).getByText('Chosen')).toBeInTheDocument()

    act(() => {
      FakeSocket.last.message(events.moveConfirmed('g8f6', 'Nf6', AFTER_E4))
      FakeSocket.last.message(events.gameState(AFTER_E4_E5, ['e4', 'Nf6'], 'white'))
    })
    expect(screen.getByTestId('last-move')).toHaveTextContent('Nf6')
    vi.useRealTimers()
  })

  it('ignores events that belong to another session', () => {
    show()
    push(events.sessionUpdated('PAUSED', '550e8400-e29b-41d4-a716-4466554400ff'))
    expect(status()).toHaveTextContent('Your move')
  })

  it('ignores a message that does not match the contract, and keeps working afterwards', () => {
    show()
    push()
    act(() => FakeSocket.last.message({ type: 'session.updated', sessionId: 'nope', status: 'DRAFT', mode: 'DEMOCRACY' }))
    expect(status()).toHaveTextContent('Your move')
    push(events.sessionUpdated('AUDIENCE_TURN'))
    expect(status()).toHaveTextContent('Viewers are choosing')
  })
})

describe('LiveDashboard: controls', () => {
  const ok = (action: string, newStatus: string) => json(200, { session: { id: SESSION_ID, status: newStatus, mode: 'DEMOCRACY' } })

  it('pauses after confirmation, calling the API', async () => {
    const { calls } = (() => {
      const r = stubApi({ [`POST /api/sessions/${SESSION_ID}/pause`]: ok('pause', 'PAUSED') })
      renderWithProviders(<LiveDashboard data={sessionResponse()} animateBoard={false} />)
      return r
    })()
    await userEvent.click(screen.getByRole('button', { name: /Pause voting/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === `/api/sessions/${SESSION_ID}/pause`)).toBe(true))
  })

  it('stops after confirmation, calling the API', async () => {
    const r = stubApi({ [`POST /api/sessions/${SESSION_ID}/stop`]: ok('stop', 'ABORTED') })
    renderWithProviders(<LiveDashboard data={sessionResponse()} animateBoard={false} />)
    await userEvent.click(screen.getByRole('button', { name: /End session/ }))
    await userEvent.click((await screen.findAllByRole('button', { name: 'End session' })).at(-1)!)
    await waitFor(() => expect(r.calls.some((c) => c.url === `/api/sessions/${SESSION_ID}/stop`)).toBe(true))
  })

  it('swaps Pause voting for Resume voting when the feed says the session is paused', async () => {
    const r = stubApi({ [`POST /api/sessions/${SESSION_ID}/resume`]: ok('resume', 'AUDIENCE_TURN') })
    renderWithProviders(<LiveDashboard data={sessionResponse()} animateBoard={false} />)
    push(events.sessionUpdated('PAUSED'))
    expect(screen.queryByRole('button', { name: /Pause/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Resume voting/ }))
    await waitFor(() => expect(r.calls.some((c) => c.url === `/api/sessions/${SESSION_ID}/resume`)).toBe(true))
  })

  it('removes the controls when the game ends', () => {
    show()
    push(events.sessionUpdated('COMPLETED'))
    expect(status()).toHaveTextContent('Game over')
    expect(screen.getByText('This session has ended.')).toBeInTheDocument()
  })

  it('shows the server’s reason if an action is refused', async () => {
    stubApi({ [`POST /api/sessions/${SESSION_ID}/stop`]: json(409, { message: 'Cannot apply ABORT to a session in COMPLETED' }) })
    renderWithProviders(<LiveDashboard data={sessionResponse()} animateBoard={false} />)
    await userEvent.click(screen.getByRole('button', { name: /End session/ }))
    await userEvent.click((await screen.findAllByRole('button', { name: 'End session' })).at(-1)!)
    expect(await screen.findByText('Cannot apply ABORT to a session in COMPLETED')).toBeInTheDocument()
  })
})

describe('LiveDashboard: Battle Royale', () => {
  const standings = [{ viewerId: 'UCa', viewerDisplayName: 'Alice', points: 20, rank: 1 }, { viewerId: 'UCb', viewerDisplayName: 'Bob', points: 10, rank: 2 }]
  const leaderboardCard = () => screen.queryByTestId('leaderboard')

  it('shows a leaderboard card in Battle Royale and not in Democracy', () => {
    const { unmount } = show(sessionResponse({ mode: 'BATTLE_ROYALE' }))
    expect(leaderboardCard()).toBeInTheDocument()
    expect(screen.getByText(/No points yet/)).toBeInTheDocument()
    expect(screen.getByText(/Battle Royale: every viewer/)).toBeInTheDocument()
    unmount()
    show(sessionResponse({ mode: 'DEMOCRACY' }))
    expect(leaderboardCard()).toBeNull()
  })

  it('starts with the standings the server sent', () => {
    show(sessionResponse({ mode: 'BATTLE_ROYALE', leaderboard: standings }))
    const rows = within(leaderboardCard()!).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('Alice')).toBeInTheDocument()
  })

  it('updates when leaderboard.updated arrives', () => {
    show(sessionResponse({ mode: 'BATTLE_ROYALE' }))
    push(events.leaderboard())
    const card = leaderboardCard()!
    expect(within(card).getByText('Alice')).toBeInTheDocument()
    expect(within(card).getByText('10')).toBeInTheDocument()
    expect(within(card).queryByText(/No points yet/)).toBeNull()
  })
})

describe('LiveDashboard: Chaos', () => {
  it('states the selection rule in the round card, for each mode', () => {
    const { unmount } = show(sessionResponse({ mode: 'DEMOCRACY' }))
    expect(screen.getByTestId('selection-rule')).toHaveTextContent('Most viewers wins')
    unmount()
    const chaos = show(sessionResponse({ mode: 'CHAOS' }))
    expect(screen.getByTestId('selection-rule')).toHaveTextContent('Uniform random')
    chaos.unmount()
    show(sessionResponse({ mode: 'CHAOS', settings: { chaosWeighting: 'WEIGHTED' } }))
    expect(screen.getByTestId('selection-rule')).toHaveTextContent('Weighted random')
  })

  it('shows chances instead of support, and no leaderboard, in a Chaos round', () => {
    show(sessionResponse({ mode: 'CHAOS' }))
    push(events.roundOpened(inSeconds(12)), events.roundUpdated())
    expect(screen.getByText('Chance of being picked')).toBeInTheDocument()
    expect(screen.queryByText('Leading')).toBeNull()
    expect(screen.queryByTestId('leaderboard')).toBeNull()
    expect(screen.getByText(/Chaos: one of the proposed moves/)).toBeInTheDocument()
  })
})
