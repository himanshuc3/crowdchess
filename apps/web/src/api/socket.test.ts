import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSocket, SESSION_ID, sessionUpdated } from '../test/fakes'
import { ReconnectingSocket, WS_CLOSE_FORBIDDEN_ORIGIN, WS_CLOSE_UNAUTHORIZED, type ConnectionState } from './socket'

type Received = Parameters<ConstructorParameters<typeof ReconnectingSocket>[0]['onEvent']>[0]

function make(overrides: Partial<ConstructorParameters<typeof ReconnectingSocket>[0]> = {}) {
  const events: Received[] = []
  const states: ConnectionState[] = []
  const rejections: string[] = []
  const unknown: unknown[] = []
  const socket = new ReconnectingSocket({
    url: 'ws://test/ws',
    sessionId: SESSION_ID,
    onEvent: (e) => events.push(e),
    onStateChange: (s) => states.push(s),
    onRejected: (m) => rejections.push(m),
    onUnknownMessage: (m) => unknown.push(m),
    createSocket: (url) => new FakeSocket(url),
    baseDelayMs: 100,
    maxDelayMs: 1000,
    jitter: 0,
    ...overrides,
  })
  return { socket, events, states, rejections, unknown }
}

beforeEach(() => {
  FakeSocket.reset()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('connecting', () => {
  it('opens a socket, subscribes to the session, and is open once the server confirms', () => {
    const { socket, states } = make()
    socket.start()
    expect(FakeSocket.last.url).toBe('ws://test/ws')
    expect(socket.state).toBe('connecting')

    FakeSocket.last.open()
    expect(JSON.parse(FakeSocket.last.sent[0])).toEqual({ event: 'subscribe', data: { sessionId: SESSION_ID } })
    expect(socket.state).toBe('connecting') // not live until the server has accepted the subscription

    FakeSocket.last.subscribed(SESSION_ID)
    expect(socket.state).toBe('open')
    expect(states).toEqual(['connecting', 'open'])
  })

  it('does nothing if started twice', () => {
    const { socket } = make()
    socket.start()
    socket.start()
    expect(FakeSocket.instances).toHaveLength(1)
  })
})

describe('events', () => {
  it('delivers valid events, in order', () => {
    const { socket, events } = make()
    socket.start()
    FakeSocket.last.open()
    FakeSocket.last.subscribed(SESSION_ID)
    FakeSocket.last.message(sessionUpdated('STREAMER_TURN'))
    FakeSocket.last.message(sessionUpdated('AUDIENCE_TURN'))
    expect(events.map((e) => e.type === 'session.updated' && e.status)).toEqual(['STREAMER_TURN', 'AUDIENCE_TURN'])
  })

  it('ignores frames that are not JSON or not objects', () => {
    const { socket, events, unknown } = make()
    socket.start()
    FakeSocket.last.open()
    for (const junk of ['not json', '42', 'null', '"text"', '[1,2]']) FakeSocket.last.message(junk)
    expect(events).toEqual([])
    expect(unknown).toEqual([]) // no `type` at all: dropped silently, not reported
  })

  it('reports an event that has a type but does not match the contract, and does not deliver it', () => {
    const { socket, events, unknown } = make()
    socket.start()
    FakeSocket.last.open()
    FakeSocket.last.message({ type: 'session.updated', sessionId: 'not-a-uuid', status: 'DRAFT', mode: 'DEMOCRACY' })
    FakeSocket.last.message({ type: 'something.else' })
    expect(events).toEqual([])
    expect(unknown).toHaveLength(2)
  })
})

describe('reconnecting', () => {
  it('reconnects with exponentially growing delays, up to a maximum', () => {
    const { socket, states } = make()
    socket.start()
    const delays: number[] = []
    for (let i = 0; i < 6; i++) {
      FakeSocket.last.drop()
      const before = FakeSocket.instances.length
      // find the delay by stepping time until a new socket appears
      let waited = 0
      while (FakeSocket.instances.length === before && waited < 5000) {
        vi.advanceTimersByTime(50)
        waited += 50
      }
      delays.push(waited)
    }
    expect(delays).toEqual([100, 200, 400, 800, 1000, 1000])
    expect(states).toContain('reconnecting')
    expect(socket.state).toBe('reconnecting')
  })

  it('starts the backoff over after a successful connection', () => {
    const { socket } = make()
    socket.start()
    FakeSocket.last.drop()
    vi.advanceTimersByTime(100)
    FakeSocket.last.drop()
    vi.advanceTimersByTime(200)
    FakeSocket.last.open()
    FakeSocket.last.subscribed(SESSION_ID)
    expect(socket.state).toBe('open')

    FakeSocket.last.drop()
    const before = FakeSocket.instances.length
    vi.advanceTimersByTime(99)
    expect(FakeSocket.instances).toHaveLength(before) // back to the short first delay
    vi.advanceTimersByTime(1)
    expect(FakeSocket.instances).toHaveLength(before + 1)
  })

  it('subscribes again on every new connection', () => {
    const { socket } = make()
    socket.start()
    FakeSocket.last.open()
    FakeSocket.last.subscribed(SESSION_ID)
    FakeSocket.last.drop()
    vi.advanceTimersByTime(100)
    FakeSocket.last.open()
    expect(FakeSocket.instances).toHaveLength(2)
    expect(JSON.parse(FakeSocket.last.sent[0])).toEqual({ event: 'subscribe', data: { sessionId: SESSION_ID } })
  })

  it('spreads reconnects with jitter within the configured fraction', () => {
    for (const [random, expected] of [[0, 50], [0.5, 100], [1, 150]] as const) {
      FakeSocket.reset()
      const { socket } = make({ jitter: 0.5, random: () => random })
      socket.start()
      FakeSocket.last.drop()
      vi.advanceTimersByTime(expected - 1)
      expect(FakeSocket.instances).toHaveLength(1)
      vi.advanceTimersByTime(1)
      expect(FakeSocket.instances).toHaveLength(2)
      socket.stop()
    }
  })

  it('keeps delivering events from the new connection', () => {
    const { socket, events } = make()
    socket.start()
    FakeSocket.last.drop()
    vi.advanceTimersByTime(100)
    FakeSocket.last.open()
    FakeSocket.last.subscribed(SESSION_ID)
    FakeSocket.last.message(sessionUpdated('STREAMER_TURN'))
    expect(events).toHaveLength(1)
  })
})

describe('giving up', () => {
  it('does not retry when the server rejects our credentials (4401)', () => {
    const { socket, states } = make()
    socket.start()
    FakeSocket.last.open()
    FakeSocket.last.drop(WS_CLOSE_UNAUTHORIZED)
    vi.advanceTimersByTime(60_000)
    expect(FakeSocket.instances).toHaveLength(1)
    expect(socket.state).toBe('unauthorized')
    expect(states.at(-1)).toBe('unauthorized')
  })

  it('does not retry when the server refuses the page’s origin (4403), and reports why', () => {
    const { socket, states, rejections } = make()
    socket.start()
    FakeSocket.last.drop(WS_CLOSE_FORBIDDEN_ORIGIN)
    vi.advanceTimersByTime(60_000)
    expect(FakeSocket.instances).toHaveLength(1)
    expect(socket.state).toBe('rejected')
    expect(states.at(-1)).toBe('rejected')
    expect(rejections).toEqual([expect.stringMatching(/does not accept live updates from this address/)])
  })

  it('does not retry when the server refuses the subscription, and reports why', () => {
    const { socket, rejections } = make()
    socket.start()
    FakeSocket.last.open()
    FakeSocket.last.message({ event: 'error', data: { message: 'session not found' } })
    return Promise.resolve().then(() => {
      vi.advanceTimersByTime(60_000)
      expect(FakeSocket.instances).toHaveLength(1)
      expect(socket.state).toBe('rejected')
      expect(rejections).toEqual(['session not found'])
    })
  })

  it('stop() closes the socket, cancels a pending reconnect, and ignores late frames', () => {
    const { socket, events } = make()
    socket.start()
    const first = FakeSocket.last
    first.drop()
    socket.stop()
    vi.advanceTimersByTime(60_000)
    expect(FakeSocket.instances).toHaveLength(1)
    expect(socket.state).toBe('closed')

    // stopping while connected
    FakeSocket.reset()
    const other = make()
    other.socket.start()
    const live = FakeSocket.last
    live.open()
    live.subscribed(SESSION_ID)
    other.socket.stop()
    expect(live.closed).toBe(true)
    live.message(sessionUpdated('STREAMER_TURN')) // arrives after stop
    expect(other.events).toEqual([])
    expect(events).toEqual([])
  })

  it('can be started again after being stopped', () => {
    const { socket } = make()
    socket.start()
    socket.stop()
    socket.start()
    expect(FakeSocket.instances).toHaveLength(2)
    expect(socket.state).toBe('connecting')
  })
})

