import { screen, waitFor, within } from '@testing-library/react'
import type { GetSessionResponse, WSEvent } from '@crowdchess/contracts'
import type { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SocketLike } from '../api/socket'
import { renderWithProviders } from '../test/utils'
import { AFTER_E4, AFTER_E4_E5, CANDIDATES, events, ROUND_ID, ROUND_2_ID, SESSION_ID, sessionResponse } from './fixtures'
import { LiveDashboard } from './LiveDashboard'

/**
 * These tests run the dashboard against a real WebSocket server on localhost. Both ends are `ws`
 * and the connection is real TCP, so dropped connections, a server going away, reconnects and
 * resubscribing all happen for real. (jsdom's own WebSocket cannot be used here: under Node 26 it
 * fails delivering events because jsdom and Node have different `Event` classes.)
 */
class MockFeed {
  server!: WebSocketServer
  clients = new Set<WebSocket>()
  subscribes = 0
  connections = 0
  port = 0
  /** What REST would answer; tests change it as the "server" moves on. */
  session: GetSessionResponse = sessionResponse()
  fetches = 0
  closeWith: number | null = null

  async start(port = 0) {
    this.server = new WebSocketServer({ port, host: '127.0.0.1' })
    await new Promise<void>((resolve) => this.server.once('listening', resolve))
    this.port = (this.server.address() as AddressInfo).port
    this.server.on('connection', (socket) => {
      this.connections++
      if (this.closeWith !== null) return void socket.close(this.closeWith, 'unauthorized')
      this.clients.add(socket)
      socket.on('close', () => this.clients.delete(socket))
      socket.on('message', (data) => {
        const msg = JSON.parse(data.toString())
        if (msg.event === 'subscribe') {
          this.subscribes++
          socket.send(JSON.stringify({ event: 'subscribed', data: { sessionId: msg.data.sessionId } }))
        }
      })
    })
  }
  send(event: WSEvent) {
    for (const c of this.clients) c.send(JSON.stringify(event))
  }
  dropClients() {
    for (const c of this.clients) c.terminate()
  }
  async stop() {
    this.dropClients()
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }
  fetchSession = async () => {
    this.fetches++
    return this.session
  }
}

let feed: MockFeed
beforeEach(async () => {
  feed = new MockFeed()
  await feed.start()
})
afterEach(async () => {
  await feed.stop().catch(() => {})
})

function show(data = sessionResponse()) {
  feed.session = data
  return renderWithProviders(
    <LiveDashboard data={data} animateBoard={false} fetchSession={feed.fetchSession} socket={{ url: `ws://127.0.0.1:${feed.port}`, createSocket: (url) => new WebSocket(url) as unknown as SocketLike, baseDelayMs: 20, maxDelayMs: 80, jitter: 0 }} />,
  )
}
const live = () => waitFor(() => expect(screen.getByTestId('connection-badge')).toHaveAttribute('data-state', 'open'))
const status = () => screen.getByTestId('session-status')
const candidateRows = () => within(screen.getByTestId('round-panel')).queryAllByRole('listitem')
const pieceOn = (square: string) => document.querySelector(`[data-square="${square}"] [data-piece]`)?.getAttribute('data-piece') ?? null
const inSeconds = (n: number) => new Date(Date.now() + n * 1000).toISOString()

describe('real-time updates over a real WebSocket', () => {
  it('connects, subscribes to the session, and catches up over REST', async () => {
    show()
    await live()
    expect(feed.subscribes).toBe(1)
    await waitFor(() => expect(feed.fetches).toBe(1))
  })

  it('runs a whole round: every component follows the events as they are pushed', async () => {
    show()
    await live()

    feed.send(events.sessionUpdated('AUDIENCE_TURN'))
    feed.send(events.gameState(AFTER_E4, ['e4'], 'black'))
    await waitFor(() => expect(status()).toHaveTextContent('Viewers are choosing'))
    await waitFor(() => expect(pieceOn('e4')).toBe('wP'))
    await waitFor(() => expect(screen.getByTestId('last-move')).toHaveTextContent('e4'))

    feed.send(events.roundOpened(inSeconds(20)))
    await waitFor(() => expect(screen.getByTestId('round-countdown')).toHaveTextContent(/0:(19|20)/))

    feed.send(events.roundUpdated())
    await waitFor(() => expect(candidateRows()).toHaveLength(3))
    expect(within(candidateRows()[1]).getByText('Leading')).toBeInTheDocument()

    feed.send(events.roundUpdated([CANDIDATES[0], { ...CANDIDATES[1], submissionCount: 1 }, CANDIDATES[2]], 4))
    await waitFor(() => expect(within(candidateRows()[0]).getByText('Leading')).toBeInTheDocument())

    feed.send(events.roundClosed('SUBMITTING', 'e7e5', 'e5'))
    await waitFor(() => expect(within(candidateRows()[0]).getByText('Chosen')).toBeInTheDocument())

    feed.send(events.moveConfirmed('e7e5', 'e5', AFTER_E4_E5))
    feed.send(events.gameState(AFTER_E4_E5, ['e4', 'e5'], 'white'))
    feed.send(events.sessionUpdated('STREAMER_TURN'))
    await waitFor(() => expect(pieceOn('e5')).toBe('bP'))
    await waitFor(() => expect(screen.getByTestId('last-move')).toHaveTextContent('e5'))
    expect(status()).toHaveTextContent('Your move')
  })

  it('survives a dropped connection: warns, reconnects, resubscribes, and rebuilds from the server', async () => {
    show()
    await live()
    feed.send(events.sessionUpdated('AUDIENCE_TURN'))
    await waitFor(() => expect(status()).toHaveTextContent('Viewers are choosing'))

    // While the connection is down, the game moves on and the round finishes.
    feed.session = sessionResponse({
      status: 'STREAMER_TURN',
      game: { id: 'g', platformGameId: 'x', botColor: 'black', currentFen: AFTER_E4_E5, status: 'ACTIVE', moveList: ['e4', 'e5'] },
      round: { id: ROUND_ID, ply: 1, mode: 'DEMOCRACY', status: 'CONFIRMED', opensAt: inSeconds(-30), closesAt: inSeconds(-10), selectedMove: 'e7e5', extended: false, candidates: CANDIDATES, totalSubmissions: 6 },
    })
    feed.dropClients()

    await waitFor(() => expect(screen.getByTestId('connection-badge')).toHaveAttribute('data-state', 'reconnecting'))
    expect(screen.getByText('Connection lost')).toBeInTheDocument()

    await live()
    await waitFor(() => expect(feed.subscribes).toBe(2))
    await waitFor(() => expect(feed.fetches).toBe(2))
    await waitFor(() => expect(status()).toHaveTextContent('Your move'))
    await waitFor(() => expect(screen.getByTestId('last-move')).toHaveTextContent('e5'))
    await waitFor(() => expect(pieceOn('e5')).toBe('bP')) // the board redraws a tick after the state changes
    await waitFor(() => expect(within(candidateRows()[0]).getByText('Chosen')).toBeInTheDocument())
    expect(screen.queryByText('Connection lost')).toBeNull()
  })

  it('keeps trying while the whole server is down, and recovers when it comes back', async () => {
    show()
    await live()
    const { port } = feed
    await feed.stop()
    await waitFor(() => expect(screen.getByText('Connection lost')).toBeInTheDocument())
    expect(status()).toHaveTextContent('Your move') // the last known state stays

    feed.session = sessionResponse({ status: 'PAUSED' })
    await feed.start(port)
    await live()
    await waitFor(() => expect(status()).toHaveTextContent('Paused'))
    expect(screen.queryByText('Connection lost')).toBeNull()
  })

  it('applies events that arrive right after reconnecting, on top of the refreshed state', async () => {
    show()
    await live()
    feed.session = sessionResponse({ status: 'STREAMER_TURN' })
    feed.dropClients()
    await waitFor(() => expect(feed.subscribes).toBe(2), { timeout: 3000 })
    feed.send(events.sessionUpdated('AUDIENCE_TURN'))
    await waitFor(() => expect(status()).toHaveTextContent('Viewers are choosing'))
    await waitFor(() => expect(feed.fetches).toBe(2))
    expect(status()).toHaveTextContent('Viewers are choosing')
  })

  it('does not keep reconnecting when the server refuses our credentials', async () => {
    feed.closeWith = 4401
    show()
    await screen.findByText('Live updates stopped')
    const attempts = feed.connections
    await new Promise((r) => setTimeout(r, 300))
    expect(feed.connections).toBe(attempts)
    expect(screen.getByTestId('connection-badge')).toHaveAttribute('data-state', 'unauthorized')
  })

  describe('the streamer moves while viewers are still proposing', () => {
    async function inOpenRound() {
      show(sessionResponse({ status: 'AUDIENCE_TURN', game: { id: 'g', platformGameId: 'x', botColor: 'black', currentFen: AFTER_E4, status: 'ACTIVE', moveList: ['e4'] } }))
      await live()
      feed.send(events.roundOpened(inSeconds(20)))
      feed.send(events.roundUpdated())
      await waitFor(() => expect(candidateRows()).toHaveLength(3))
    }

    it('clears the stale candidates when the position changes, even if the server’s close never arrives', async () => {
      await inOpenRound()
      feed.send(events.gameState(AFTER_E4_E5, ['e4', 'e5', 'Nf3'], 'black'))
      await waitFor(() => expect(screen.getByText('Round closed')).toBeInTheDocument())
      expect(screen.getByText('No proposals to show.')).toBeInTheDocument()
    })

    it('then starts clean on the next round for the new position', async () => {
      await inOpenRound()
      feed.send(events.roundClosed('SKIPPED'))
      feed.send(events.gameState(AFTER_E4_E5, ['e4', 'e5', 'Nf3'], 'black'))
      feed.send(events.roundOpened(inSeconds(20), ROUND_2_ID, 3))
      await waitFor(() => expect(screen.getByText('No proposals yet. Viewers can suggest a move in the chat.')).toBeInTheDocument())

      feed.send(events.roundUpdated(CANDIDATES, 6, ROUND_ID)) // a straggler from the voided round
      feed.send(events.roundUpdated([CANDIDATES[2]], 1, ROUND_2_ID))
      await waitFor(() => expect(candidateRows()).toHaveLength(1))
      expect(within(candidateRows()[0]).getByText('c5')).toBeInTheDocument()
    })
  })
})

