import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { GetSessionResponse } from '@crowdchess/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSocket } from '../test/fakes'
import { renderWithProviders } from '../test/utils'
import { ConnectionAlert } from './ConnectionAlert'
import { DashboardProvider, useDashboard } from './DashboardStore'
import { AFTER_E4, AFTER_E4_E5, CANDIDATES, events, ROUND_ID, SESSION_ID, sessionResponse } from './fixtures'

/** A fetch whose answers the test hands out one at a time. */
function controlledFetch() {
  const waiting: { resolve: (v: GetSessionResponse) => void; reject: (e: Error) => void }[] = []
  const fetchSession = vi.fn(
    () =>
      new Promise<GetSessionResponse>((resolve, reject) => {
        waiting.push({ resolve, reject })
      }),
  )
  return { fetchSession, waiting, answer: (data: GetSessionResponse, i = waiting.length - 1) => act(async () => waiting[i].resolve(data)), fail: (i = waiting.length - 1) => act(async () => waiting[i].reject(new Error('network'))) }
}

function Probe() {
  const { state, connection, resync } = useDashboard()
  return (
    <div>
      <output data-testid="status">{state.status}</output>
      <output data-testid="fen">{state.game?.fen ?? ''}</output>
      <output data-testid="moves">{state.game?.moveList.join(' ') ?? ''}</output>
      <output data-testid="candidates">{state.round?.candidates.map((c) => `${c.san}:${c.submissionCount}`).join(',') ?? ''}</output>
      <output data-testid="round">{state.round ? `${state.round.status}${state.round.extended ? '+' : ''}` : 'none'}</output>
      <output data-testid="connection">{connection}</output>
      <output data-testid="resync">{resync}</output>
      <ConnectionAlert />
    </div>
  )
}
const text = (id: string) => screen.getByTestId(id).textContent

function mount(fetch = controlledFetch(), data = sessionResponse()) {
  const view = renderWithProviders(
    <DashboardProvider data={data} fetchSession={fetch.fetchSession}>
      <Probe />
    </DashboardProvider>,
  )
  return { ...view, ...fetch }
}
const connect = () =>
  act(() => {
    FakeSocket.last.open()
    FakeSocket.last.subscribed(SESSION_ID)
  })
const send = (...evs: Parameters<typeof FakeSocket.prototype.message>[0][]) => act(() => evs.forEach((e) => FakeSocket.last.message(e)))
const drop = () => act(() => FakeSocket.last.drop())
const reconnect = () => {
  act(() => void vi.advanceTimersByTime(60_000))
  connect()
}

beforeEach(() => {
  FakeSocket.reset()
  vi.stubGlobal('WebSocket', FakeSocket)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('DashboardProvider', () => {
  it('needs to be used inside its provider', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Probe />)).toThrow(/inside <DashboardProvider>/)
    quiet.mockRestore()
  })

  it('applies live events to the state', () => {
    mount()
    connect()
    send(events.sessionUpdated('AUDIENCE_TURN'), events.gameState(AFTER_E4, ['e4'], 'black'), events.roundOpened('2026-11-07T12:00:20.000Z'), events.roundUpdated())
    expect(text('status')).toBe('AUDIENCE_TURN')
    expect(text('moves')).toBe('e4')
    expect(text('round')).toBe('OPEN')
    expect(text('candidates')).toBe('e5:2,Nf6:3,c5:1')
  })

  it('handles every kind of event the server sends', () => {
    mount()
    connect()
    const all = [
      events.sessionUpdated('AUDIENCE_TURN'),
      events.gameState(AFTER_E4, ['e4'], 'black'),
      events.roundOpened('2026-11-07T12:00:20.000Z'),
      events.roundUpdated(),
      events.roundExtended('2026-11-07T12:00:25.000Z'),
      events.roundClosed('CLOSED'),
      events.moveConfirmed('g8f6', 'Nf6', AFTER_E4_E5),
      events.leaderboard(),
    ]
    expect(() => send(...all)).not.toThrow()
    expect(text('round')).toBe('CLOSED+')
  })
})

describe('catching up with the server', () => {
  it('fetches fresh state as soon as the feed opens, to fill any gap before it', async () => {
    const { fetchSession, answer } = mount()
    expect(fetchSession).not.toHaveBeenCalled()
    connect()
    expect(fetchSession).toHaveBeenCalledTimes(1)
    expect(fetchSession).toHaveBeenCalledWith(SESSION_ID)
    expect(text('resync')).toBe('loading')
    await answer(sessionResponse({ status: 'AUDIENCE_TURN' }))
    expect(text('status')).toBe('AUDIENCE_TURN')
    expect(text('resync')).toBe('idle')
  })

  it('after a dropped connection, shows that it is reconnecting, then rebuilds from the server when it is back', async () => {
    vi.useFakeTimers()
    const { fetchSession, answer } = mount()
    connect()
    await answer(sessionResponse())
    send(events.sessionUpdated('AUDIENCE_TURN'), events.roundOpened('2026-11-07T12:00:20.000Z'), events.roundUpdated())

    drop()
    expect(text('connection')).toBe('reconnecting')
    expect(screen.getByText('Connection lost')).toBeInTheDocument()
    expect(text('candidates')).toBe('e5:2,Nf6:3,c5:1') // the last known state stays on screen

    reconnect()
    expect(fetchSession).toHaveBeenCalledTimes(2)
    expect(text('connection')).toBe('open')
    expect(screen.queryByText('Connection lost')).toBeNull()

    // While we were away the round ended and the game moved on.
    await answer(
      sessionResponse({
        status: 'STREAMER_TURN',
        game: { id: 'g', platformGameId: 'x', botColor: 'black', currentFen: AFTER_E4_E5, status: 'ACTIVE', moveList: ['e4', 'Nf6'] },
        round: { id: ROUND_ID, ply: 1, mode: 'DEMOCRACY', status: 'CONFIRMED', opensAt: '2026-11-07T12:00:00.000Z', closesAt: '2026-11-07T12:00:20.000Z', selectedMove: 'g8f6', extended: false, candidates: CANDIDATES, totalSubmissions: 6 },
      }),
    )
    expect(text('status')).toBe('STREAMER_TURN')
    expect(text('moves')).toBe('e4 Nf6')
    expect(text('fen')).toBe(AFTER_E4_E5)
    expect(text('round')).toBe('CONFIRMED')
    expect(text('candidates')).toBe('e5:2,Nf6:3,c5:1') // the REST answer carries them, so nothing is lost
  })

  it('does not lose events that arrive while the refresh is in flight', async () => {
    const { answer } = mount()
    connect()
    // The server computed this answer before the next event happened.
    send(events.sessionUpdated('AUDIENCE_TURN'), events.gameState(AFTER_E4, ['e4'], 'black'))
    await answer(sessionResponse({ status: 'STREAMER_TURN' }))
    expect(text('status')).toBe('AUDIENCE_TURN') // replayed on top of the older answer
    expect(text('moves')).toBe('e4')
  })

  it('does not lose an event that arrives in the instant between the feed opening and the refresh starting', async () => {
    const { answer } = mount()
    // One batch, so nothing renders (and no effect runs) between the subscription being confirmed and the event.
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.subscribed(SESSION_ID)
      FakeSocket.last.message(events.sessionUpdated('AUDIENCE_TURN'))
    })
    await answer(sessionResponse({ status: 'STREAMER_TURN' })) // computed before that event
    expect(text('status')).toBe('AUDIENCE_TURN')
  })

  it('shows events that arrive during the refresh straight away, and keeps them after it lands', async () => {
    const { answer } = mount()
    connect()
    send(events.sessionUpdated('PAUSED'))
    expect(text('status')).toBe('PAUSED')
    await answer(sessionResponse({ status: 'STREAMER_TURN' }))
    expect(text('status')).toBe('PAUSED')
  })

  it('ignores the answer to a refresh that a newer one has replaced', async () => {
    vi.useFakeTimers()
    const { waiting, answer } = mount()
    connect()
    drop()
    reconnect() // a second refresh while the first is still unanswered
    expect(waiting).toHaveLength(2)
    await answer(sessionResponse({ status: 'PAUSED' }), 1)
    expect(text('status')).toBe('PAUSED')
    await answer(sessionResponse({ status: 'DRAFT' }), 0) // the stale one arrives late
    expect(text('status')).toBe('PAUSED')
  })

  it('keeps the last known state and says so if the refresh fails, and can try again', async () => {
    const { fetchSession, fail, answer } = mount()
    connect()
    send(events.sessionUpdated('AUDIENCE_TURN'))
    await fail()
    expect(text('resync')).toBe('failed')
    expect(text('status')).toBe('AUDIENCE_TURN')
    expect(screen.getByText('Could not refresh the dashboard')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(fetchSession).toHaveBeenCalledTimes(2)
    await answer(sessionResponse({ status: 'STREAMER_TURN' }))
    expect(text('status')).toBe('STREAMER_TURN')
    expect(screen.queryByText('Could not refresh the dashboard')).toBeNull()
  })

  it('does not refresh again while the connection simply stays open', async () => {
    const { fetchSession, answer } = mount()
    connect()
    await answer(sessionResponse())
    send(events.sessionUpdated('AUDIENCE_TURN'), events.sessionUpdated('STREAMER_TURN'))
    expect(fetchSession).toHaveBeenCalledTimes(1)
  })

  it('does nothing, and does not complain, if the page is left while a refresh is in flight', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { unmount, answer } = mount()
    connect()
    unmount()
    await answer(sessionResponse())
    expect(quiet).not.toHaveBeenCalled()
    quiet.mockRestore()
  })
})

describe('what the streamer is told about the connection', () => {
  it('says nothing while all is well', () => {
    const { container } = mount()
    connect()
    expect(container.querySelector('.ant-alert')).toBeNull()
  })

  it('says live updates stopped when signed out', () => {
    mount()
    act(() => {
      FakeSocket.last.open()
      FakeSocket.last.drop(4401)
    })
    expect(screen.getByText('Live updates stopped')).toBeInTheDocument()
    expect(text('connection')).toBe('unauthorized')
  })

  it('gives the server’s reason when it refuses the session', async () => {
    mount()
    await act(async () => {
      FakeSocket.last.open()
      FakeSocket.last.message({ event: 'error', data: { message: 'session not found' } })
    })
    expect(screen.getByText('Live updates unavailable')).toBeInTheDocument()
    expect(screen.getByText('session not found')).toBeInTheDocument()
  })

  it('stops showing the warning once the connection is back', async () => {
    vi.useFakeTimers()
    const { answer } = mount()
    connect()
    await answer(sessionResponse())
    drop()
    expect(screen.getByText('Connection lost')).toBeInTheDocument()
    reconnect()
    expect(screen.queryByText('Connection lost')).toBeNull()
  })
})
