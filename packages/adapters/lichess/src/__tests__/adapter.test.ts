import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  LichessAuthError,
  LichessClient,
  LichessGameAdapter,
  LichessNotFoundError,
  type GameStreamEvent,
  type IncomingEvent,
} from '../index.js'
import { MockLichess } from '../testing/index.js'

let mock: MockLichess
let adapter: LichessGameAdapter
let reconnects: { stream: string; attempt: number }[]
let bad: unknown[]

beforeEach(async () => {
  mock = await MockLichess.start()
  reconnects = []
  bad = []
  adapter = makeAdapter(mock.token)
})
afterEach(async () => {
  await mock.close()
})

function makeAdapter(token: string, maxReconnects = 5) {
  return new LichessGameAdapter(new LichessClient({ token, baseUrl: mock.url, maxRetries: 0 }), {
    maxReconnects,
    backoff: { baseMs: 1, maxMs: 2, jitter: 0 },
    onReconnect: (i) => reconnects.push(i),
    onBadEvent: (i) => bad.push(i.error),
  })
}

async function take<T>(gen: AsyncGenerator<T>, n: number): Promise<T[]> {
  const out: T[] = []
  for await (const item of gen) {
    out.push(item)
    if (out.length === n) break
  }
  await gen.return(undefined)
  return out
}

describe('incoming events', () => {
  it('delivers a challenge, and accepting it starts a game', async () => {
    const abort = new AbortController()
    const events = adapter.streamIncomingEvents(abort.signal)
    const received: IncomingEvent[] = []
    const reader = (async () => {
      for await (const e of events) {
        received.push(e)
        if (e.type === 'challenge') await adapter.acceptChallenge(e.challengeId)
        if (e.type === 'gameStart') break
      }
    })()
    await expect.poll(() => mock.connections.get('/api/stream/event')).toBe(1)
    mock.sendChallenge('chal1')
    await reader
    abort.abort()

    expect(received.map((e) => e.type)).toEqual(['challenge', 'gameStart'])
    expect(received[0]).toMatchObject({ challengeId: 'chal1', challenger: { id: 'streamer' } })
    expect(mock.accepted).toEqual(['chal1'])
  })

  it('replays a pending challenge sent before connecting', async () => {
    mock.sendChallenge('early')
    const [first] = await take(adapter.streamIncomingEvents(), 1)
    expect(first).toMatchObject({ type: 'challenge', challengeId: 'early' })
  })

  it('declines a challenge', async () => {
    mock.sendChallenge('nope')
    await adapter.declineChallenge('nope')
    expect(mock.declined).toEqual(['nope'])
  })
})

describe('game stream', () => {
  it('starts with gameFull, then follows streamer and bot moves, and ends when the game ends', async () => {
    mock.startGame('g1')
    const seen: GameStreamEvent[] = []
    const reader = (async () => {
      for await (const e of adapter.streamGame('g1')) {
        seen.push(e)
        if (e.type === 'gameFull') mock.playStreamerMove('g1', 'e2e4')
        if (e.type === 'gameState' && e.moves.length === 1) await adapter.submitMove('g1', 'e7e5')
        if (e.type === 'gameState' && e.moves.length === 2) mock.finishGame('g1', 'resign', 'black')
      }
    })()
    await reader

    expect(seen.map((e) => (e.type === 'gameState' ? `${e.type}:${e.moves.join(',')}:${e.status}` : e.type))).toEqual([
      'gameFull',
      'gameState:e2e4:started',
      'gameState:e2e4,e7e5:started',
      'gameState:e2e4,e7e5:resign',
    ])
    expect(mock.botMoves).toEqual(['g1:e7e5'])
    expect(seen.at(-1)).toMatchObject({ winner: 'black' })
  })

  it('reconnects after a drop and the second gameFull contains moves missed while offline', async () => {
    mock.startGame('g1')
    const seen: GameStreamEvent[] = []
    for await (const e of adapter.streamGame('g1')) {
      seen.push(e)
      if (seen.length === 1) {
        mock.dropStreams()
        // While disconnected, the streamer moves and the bot moves.
        mock.playStreamerMove('g1', 'e2e4')
        mock.games.get('g1')!.moves.push('e7e5')
      } else if (e.type === 'gameFull') {
        mock.finishGame('g1', 'draw')
      }
    }
    expect(reconnects).toHaveLength(1)
    expect(reconnects[0]).toMatchObject({ stream: 'game:g1', attempt: 1 })
    const fulls = seen.filter((e): e is Extract<GameStreamEvent, { type: 'gameFull' }> => e.type === 'gameFull')
    expect(fulls).toHaveLength(2)
    expect(fulls[0].moves).toEqual([])
    expect(fulls[1].moves).toEqual(['e2e4', 'e7e5'])
    expect(mock.connections.get('/api/bot/game/stream/g1')).toBe(2)
  })

  it('returns immediately for a game that is already over', async () => {
    mock.startGame('g1', { moves: ['f2f3'] })
    mock.finishGame('g1', 'mate', 'white')
    const seen = await take(adapter.streamGame('g1'), 5)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ type: 'gameFull', status: 'mate', winner: 'white' })
  })

  it('stops quietly when the signal aborts', async () => {
    mock.startGame('g1')
    const abort = new AbortController()
    const seen: GameStreamEvent[] = []
    for await (const e of adapter.streamGame('g1', abort.signal)) {
      seen.push(e)
      abort.abort()
    }
    expect(seen).toHaveLength(1)
  })

  it('retries after a 503 when opening, then streams', async () => {
    mock.startGame('g1')
    mock.finishGame('g1', 'draw')
    mock.failNext(2, 503, { path: /game\/stream/ })
    const seen = await take(adapter.streamGame('g1'), 1)
    expect(seen[0].type).toBe('gameFull')
    expect(reconnects.map((r) => r.attempt)).toEqual([1, 2])
  })

  it('gives up after maxReconnects consecutive failures', async () => {
    mock.startGame('g1')
    mock.failNext(10, 503, { path: /game\/stream/ })
    adapter = makeAdapter(mock.token, 2)
    await expect(take(adapter.streamGame('g1'), 1)).rejects.toThrow(/503/)
    expect(reconnects).toHaveLength(2)
  })

  it('does not reconnect on 404 or a bad token', async () => {
    await expect(take(adapter.streamGame('missing'), 1)).rejects.toThrow(LichessNotFoundError)
    const unauthorized = makeAdapter('wrong-token')
    await expect(take(unauthorized.streamIncomingEvents(), 1)).rejects.toThrow(LichessAuthError)
    expect(reconnects).toHaveLength(0)
  })
})

describe('actions', () => {
  it('submits a UCI move for the bot and reports Lichess’s refusal when it is not the bot’s turn', async () => {
    mock.startGame('g1')
    await expect(adapter.submitMove('g1', 'e7e5')).rejects.toThrow(/Not your turn/)
    mock.playStreamerMove('g1', 'e2e4')
    await adapter.submitMove('g1', 'e7e5')
    expect(mock.botMoves).toEqual(['g1:e7e5'])
  })

  it('resigns and aborts', async () => {
    mock.startGame('g1')
    mock.startGame('g2')
    await adapter.resign('g1')
    await adapter.abort('g2')
    expect(mock.games.get('g1')).toMatchObject({ status: 'resign', winner: 'white' })
    expect(mock.games.get('g2')?.status).toBe('aborted')
  })

  it('survives a 429 on a move and succeeds on retry', async () => {
    mock.startGame('g1')
    mock.playStreamerMove('g1', 'e2e4')
    const slept: number[] = []
    const retrying = new LichessGameAdapter(
      new LichessClient({ token: mock.token, baseUrl: mock.url, sleep: async (ms) => void slept.push(ms) }),
    )
    mock.failNext(1, 429, { headers: { 'Retry-After': '2' } })
    await retrying.submitMove('g1', 'e7e5')
    expect(slept).toEqual([2000])
    expect(mock.botMoves).toEqual(['g1:e7e5'])
  })
})

describe('MockLichess bookkeeping used by end-to-end tests', () => {
  it('counts open streams and clears them on reset', async () => {
    mock.startGame('g1')
    const abort = new AbortController()
    const events = adapter.streamIncomingEvents(abort.signal)
    const game = adapter.streamGame('g1', abort.signal)
    void events.next()
    void game.next()
    await expect.poll(() => mock.openGameStreams).toBe(1)
    await expect.poll(() => mock.openEventStreams).toBe(1)

    mock.reset()
    expect(mock.games.size).toBe(0)
    expect(mock.botMoves).toEqual([])
    expect(mock.openGameStreams).toBe(0)
    abort.abort()
  })
})
