import { describe, it, expect } from 'vitest'
import { backoffDelay, isFinishedStatus, normalizeGameEvent, normalizeIncomingEvent, splitMoves } from '../index.js'

describe('normalizeIncomingEvent', () => {
  it('normalizes a challenge', () => {
    const event = normalizeIncomingEvent({
      type: 'challenge',
      challenge: {
        id: 'abc123',
        status: 'created',
        challenger: { id: 'streamer', name: 'Streamer', rating: 1800 },
        variant: { key: 'standard', name: 'Standard' },
        rated: true,
        speed: 'rapid',
        color: 'white',
        extra: 'ignored',
      },
    })
    expect(event).toEqual({
      type: 'challenge',
      challengeId: 'abc123',
      challenger: { id: 'streamer', name: 'Streamer' },
      rated: true,
      variant: 'standard',
      speed: 'rapid',
      color: 'white',
    })
  })

  it('reads gameStart ids from either `gameId` or `id`', () => {
    expect(normalizeIncomingEvent({ type: 'gameStart', game: { gameId: 'g1', fullId: 'g1xxxx' } })).toEqual({ type: 'gameStart', gameId: 'g1' })
    expect(normalizeIncomingEvent({ type: 'gameFinish', game: { id: 'g2' } })).toEqual({ type: 'gameFinish', gameId: 'g2' })
  })

  it('normalizes cancelled and declined challenges', () => {
    expect(normalizeIncomingEvent({ type: 'challengeCanceled', challenge: { id: 'c1' } })).toEqual({ type: 'challengeCanceled', challengeId: 'c1' })
    expect(normalizeIncomingEvent({ type: 'challengeDeclined', challenge: { id: 'c2' } })).toEqual({ type: 'challengeDeclined', challengeId: 'c2' })
  })

  it('ignores unknown event types and non-objects', () => {
    expect(normalizeIncomingEvent({ type: 'somethingNew' })).toBeNull()
    expect(normalizeIncomingEvent('hello')).toBeNull()
    expect(normalizeIncomingEvent(null)).toBeNull()
  })

  it('throws for a known type with a malformed body', () => {
    expect(() => normalizeIncomingEvent({ type: 'challenge', challenge: {} })).toThrow()
    expect(() => normalizeIncomingEvent({ type: 'gameStart', game: {} })).toThrow()
  })
})

describe('normalizeGameEvent', () => {
  const gameFull = {
    type: 'gameFull',
    id: 'g1',
    white: { id: 'streamer', name: 'Streamer' },
    black: { id: 'crowdchessbot', name: 'crowdchessbot' },
    initialFen: 'startpos',
    state: { type: 'gameState', moves: 'e2e4 e7e5', wtime: 1, btime: 1, status: 'started' },
  }

  it('normalizes gameFull with a startpos and a move list', () => {
    expect(normalizeGameEvent(gameFull)).toEqual({
      type: 'gameFull',
      gameId: 'g1',
      white: { id: 'streamer', name: 'Streamer' },
      black: { id: 'crowdchessbot', name: 'crowdchessbot' },
      initialFen: null,
      moves: ['e2e4', 'e7e5'],
      status: 'started',
    })
  })

  it('keeps a custom initial FEN', () => {
    const fen = '8/8/8/8/8/8/4k3/4K2R w K - 0 1'
    expect(normalizeGameEvent({ ...gameFull, initialFen: fen })).toMatchObject({ initialFen: fen })
  })

  it('handles an empty move string', () => {
    expect(normalizeGameEvent({ type: 'gameState', moves: '', status: 'started' })).toEqual({ type: 'gameState', moves: [], status: 'started' })
  })

  it('carries the winner on a finished game', () => {
    expect(normalizeGameEvent({ type: 'gameState', moves: 'f2f3', status: 'resign', winner: 'black' })).toEqual({
      type: 'gameState',
      moves: ['f2f3'],
      status: 'resign',
      winner: 'black',
    })
  })

  it('represents an AI/anonymous player as null', () => {
    expect(normalizeGameEvent({ ...gameFull, white: { aiLevel: 3 } })).toMatchObject({ white: null })
  })

  it('normalizes chat lines and opponentGone', () => {
    expect(normalizeGameEvent({ type: 'chatLine', room: 'player', username: 'bob', text: 'gl' })).toEqual({ type: 'chatLine', room: 'player', username: 'bob', text: 'gl' })
    expect(normalizeGameEvent({ type: 'opponentGone', gone: true, claimWinInSeconds: 30 })).toEqual({ type: 'opponentGone', gone: true, claimWinInSeconds: 30 })
  })

  it('ignores unknown types', () => {
    expect(normalizeGameEvent({ type: 'ping' })).toBeNull()
  })
})

describe('helpers', () => {
  it('splitMoves', () => {
    expect(splitMoves('')).toEqual([])
    expect(splitMoves('  ')).toEqual([])
    expect(splitMoves('e2e4  e7e5 ')).toEqual(['e2e4', 'e7e5'])
  })

  it('isFinishedStatus', () => {
    expect(isFinishedStatus('created')).toBe(false)
    expect(isFinishedStatus('started')).toBe(false)
    for (const s of ['mate', 'resign', 'draw', 'aborted', 'outoftime', 'timeout'] as const) expect(isFinishedStatus(s)).toBe(true)
  })

  it('backoffDelay grows exponentially, is capped, and applies jitter', () => {
    const noJitter = { baseMs: 100, maxMs: 1000, jitter: 0 }
    expect([1, 2, 3, 4, 5, 6].map((n) => backoffDelay(n, noJitter))).toEqual([100, 200, 400, 800, 1000, 1000])
    expect(backoffDelay(1, { baseMs: 100, jitter: 0.5 }, () => 1)).toBe(150)
    expect(backoffDelay(1, { baseMs: 100, jitter: 0.5 }, () => 0)).toBe(50)
  })
})
