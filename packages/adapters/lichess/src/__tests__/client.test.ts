import { describe, it, expect, vi } from 'vitest'
import {
  LichessAuthError,
  LichessClient,
  LichessNetworkError,
  LichessNotFoundError,
  LichessRateLimitError,
  LichessRequestError,
  LichessServerError,
} from '../index.js'

const json = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

function setup(responses: (Response | Error)[], options: { maxRetries?: number } = {}) {
  const queue = [...responses]
  const calls: { url: string; init: RequestInit }[] = []
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const next = queue.shift()
    if (!next) throw new Error('unexpected extra request')
    if (next instanceof Error) throw next
    return next
  })
  const sleeps: number[] = []
  const client = new LichessClient({
    token: 'tok',
    baseUrl: 'https://lichess.test/',
    fetch: fetchMock as unknown as typeof fetch,
    sleep: async (ms) => void sleeps.push(ms),
    backoff: { baseMs: 10, jitter: 0 },
    ...options,
  })
  return { client, calls, sleeps }
}

describe('requests', () => {
  it('sends the bearer token and hits the right endpoints', async () => {
    const { client, calls } = setup([json(200), json(200), json(200), json(200), json(200)])
    await client.acceptChallenge('chal1')
    await client.declineChallenge('chal2', 'later')
    await client.submitMove('game1', 'e7e5')
    await client.resign('game1')
    await client.abort('game1')

    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'POST https://lichess.test/api/challenge/chal1/accept',
      'POST https://lichess.test/api/challenge/chal2/decline',
      'POST https://lichess.test/api/bot/game/game1/move/e7e5',
      'POST https://lichess.test/api/bot/game/game1/resign',
      'POST https://lichess.test/api/bot/game/game1/abort',
    ])
    for (const call of calls) expect((call.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(String(calls[1].init.body)).toBe('reason=later')
  })

  it('URL-encodes path segments', async () => {
    const { client, calls } = setup([json(200)])
    await client.submitMove('a/b', 'e7e8q')
    expect(calls[0].url).toBe('https://lichess.test/api/bot/game/a%2Fb/move/e7e8q')
  })

  it('returns the bot account', async () => {
    const { client } = setup([json(200, { id: 'mybot', username: 'MyBot', title: 'BOT' })])
    expect(await client.getAccount()).toEqual({ id: 'mybot', username: 'MyBot' })
  })

  it('requires a token', () => {
    expect(() => new LichessClient({ token: '' })).toThrow(LichessAuthError)
  })
})

describe('error handling', () => {
  it.each([401, 403])('maps %i to LichessAuthError without retrying', async (status) => {
    const { client, calls } = setup([json(status, { error: 'No such token' })])
    await expect(client.getAccount()).rejects.toThrow(LichessAuthError)
    expect(calls).toHaveLength(1)
  })

  it('maps 404 to LichessNotFoundError without retrying', async () => {
    const { client, calls } = setup([json(404, { error: 'Not found' })])
    await expect(client.abort('gone')).rejects.toThrow(LichessNotFoundError)
    expect(calls).toHaveLength(1)
  })

  it('maps 400 to LichessRequestError and keeps Lichess’s message', async () => {
    const { client, calls } = setup([json(400, { error: 'Not your turn' })])
    const err = await client.submitMove('g', 'e7e5').catch((e) => e)
    expect(err).toBeInstanceOf(LichessRequestError)
    expect(err.message).toContain('Not your turn')
    expect(err.status).toBe(400)
    expect(calls).toHaveLength(1)
  })

  it('waits for Retry-After on 429 and then succeeds', async () => {
    const { client, calls, sleeps } = setup([json(429, {}, { 'Retry-After': '7' }), json(200)])
    await client.submitMove('g', 'e7e5')
    expect(calls).toHaveLength(2)
    expect(sleeps).toEqual([7000])
  })

  it('waits a full minute on 429 without Retry-After', async () => {
    const { client, sleeps } = setup([json(429), json(200)])
    await client.submitMove('g', 'e7e5')
    expect(sleeps).toEqual([60_000])
  })

  it('gives up on 429 after maxRetries and exposes retryAfterMs', async () => {
    const { client, calls } = setup([json(429), json(429), json(429)], { maxRetries: 2 })
    const err = await client.submitMove('g', 'e7e5').catch((e) => e)
    expect(err).toBeInstanceOf(LichessRateLimitError)
    expect(err.retryAfterMs).toBe(60_000)
    expect(calls).toHaveLength(3)
  })

  it('retries 5xx with backoff', async () => {
    const { client, calls, sleeps } = setup([json(503), json(502), json(200)])
    await client.acceptChallenge('c')
    expect(calls).toHaveLength(3)
    expect(sleeps).toEqual([10, 20])
  })

  it('throws LichessServerError when 5xx persists', async () => {
    const { client } = setup([json(500), json(500)], { maxRetries: 1 })
    await expect(client.acceptChallenge('c')).rejects.toThrow(LichessServerError)
  })

  it('retries network errors, then reports LichessNetworkError', async () => {
    const ok = setup([new TypeError('fetch failed'), json(200)])
    await ok.client.acceptChallenge('c')
    expect(ok.calls).toHaveLength(2)

    const bad = setup([new TypeError('fetch failed'), new TypeError('fetch failed')], { maxRetries: 1 })
    await expect(bad.client.acceptChallenge('c')).rejects.toThrow(LichessNetworkError)
  })
})

describe('streams', () => {
  it('requests NDJSON and returns the body', async () => {
    const { client, calls } = setup([new Response('{"a":1}\n', { status: 200 })])
    const body = await client.openEventStream()
    expect(body).toBeInstanceOf(ReadableStream)
    expect((calls[0].init.headers as Record<string, string>).Accept).toBe('application/x-ndjson')
  })

  it('does not retry opening a stream (the adapter reconnects)', async () => {
    const { client, calls } = setup([json(503)])
    await expect(client.openGameStream('g')).rejects.toThrow(LichessServerError)
    expect(calls).toHaveLength(1)
  })
})
