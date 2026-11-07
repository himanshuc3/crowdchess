import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  BoundedSet,
  RefreshingTokenProvider,
  streamChat,
  YoutubeAuthError,
  YoutubeChatEndedError,
  YoutubeClient,
  YoutubeOAuth,
  YoutubeRateLimitError,
  type ChatMessage,
  type ChatStreamOptions,
} from '../index.js'
import { MockYoutube } from '../testing/index.js'

let mock: MockYoutube
let client: YoutubeClient
const CHAT = 'chat-b1'

beforeEach(async () => {
  mock = await MockYoutube.start()
  mock.addBroadcast({ id: 'b1' })
  const oauth = new YoutubeOAuth({ clientId: mock.clientId, clientSecret: mock.clientSecret, redirectUri: 'http://x', tokenUrl: mock.tokenUrl })
  const tokens = await oauth.exchangeCode(mock.issueCode())
  client = new YoutubeClient({ tokens: new RefreshingTokenProvider(oauth, tokens.refreshToken, { initial: tokens }), baseUrl: mock.url })
})
afterEach(async () => {
  await mock.close()
})

const fast: ChatStreamOptions = { minIntervalMs: 1, backoff: { baseMs: 1, maxMs: 4 } }

/** Collects messages until `count` arrive (or the stream throws), then stops it. */
async function take(options: ChatStreamOptions, count: number, during?: () => unknown): Promise<ChatMessage[]> {
  const abort = new AbortController()
  const out: ChatMessage[] = []
  setTimeout(() => during?.(), 5)
  for await (const m of streamChat(client, CHAT, { ...fast, ...options, signal: abort.signal })) {
    out.push(m)
    if (out.length >= count) abort.abort()
  }
  return out
}

describe('streamChat', () => {
  it('yields messages as they arrive, in order', async () => {
    mock.addMessage(CHAT, { text: 'e4', id: 'm1' })
    const messages = await take({}, 3, () => {
      mock.addMessage(CHAT, { text: 'e5', id: 'm2' })
      setTimeout(() => mock.addMessage(CHAT, { text: 'Nf3', id: 'm3' }), 20)
    })
    expect(messages.map((m) => m.text)).toEqual(['e4', 'e5', 'Nf3'])
  })

  it('skips messages that were already in the chat when asked to', async () => {
    mock.addMessage(CHAT, { text: 'old', id: 'old1' })
    // The new message must arrive after the first poll, or it would count as "already there".
    const messages = await take({ skipExisting: true }, 1, async () => {
      await vi.waitFor(() => expect(mock.requests.some((r) => r.includes('liveChat/messages'))).toBe(true))
      mock.addMessage(CHAT, { text: 'new', id: 'new1' })
    })
    expect(messages.map((m) => m.text)).toEqual(['new'])
  })

  it('never yields the same message id twice, even if YouTube repeats the whole chat', async () => {
    mock.repeatWholeChat = true
    mock.addMessage(CHAT, { text: 'a', id: 'm1' })
    mock.addMessage(CHAT, { text: 'b', id: 'm2' })
    const abort = new AbortController()
    const seen: string[] = []
    setTimeout(() => mock.addMessage(CHAT, { text: 'c', id: 'm3' }), 30)
    setTimeout(() => abort.abort(), 150)
    for await (const m of streamChat(client, CHAT, { ...fast, signal: abort.signal })) seen.push(m.id)
    expect(seen).toEqual(['m1', 'm2', 'm3'])
    expect(mock.requests.filter((r) => r.includes('liveChat')).length).toBeGreaterThan(3) // it did poll repeatedly
  })

  it('follows YouTube’s polling interval within the bounds', async () => {
    mock.pollingIntervalMillis = 5000
    const sleeps: number[] = []
    const abort = new AbortController()
    const run = (async () => {
      for await (const _ of streamChat(client, CHAT, {
        signal: abort.signal,
        minIntervalMs: 100,
        maxIntervalMs: 2000,
        sleep: async (ms) => {
          sleeps.push(ms)
          if (sleeps.length === 2) abort.abort()
        },
      })) {
        // no messages
      }
    })()
    await run
    expect(sleeps).toEqual([2000, 2000]) // capped from 5000
    mock.pollingIntervalMillis = 1
    const floor: number[] = []
    const abort2 = new AbortController()
    for await (const _ of streamChat(client, CHAT, { signal: abort2.signal, minIntervalMs: 250, sleep: async (ms) => (floor.push(ms), abort2.abort()) })) {
      // no messages
    }
    expect(floor).toEqual([250])
  })

  it('retries transient errors with backoff and carries on', async () => {
    mock.failNext(2, 503, { path: /liveChat/ })
    const retries: number[] = []
    const messages = await take({ onRetry: (i) => retries.push(i.attempt) }, 1, () => mock.addMessage(CHAT, { text: 'e4', id: 'm1' }))
    expect(messages.map((m) => m.id)).toEqual(['m1'])
    expect(retries).toEqual([1, 2])
  })

  it('waits at least as long as a rate-limit response asks', async () => {
    mock.failNext(1, 403, { reason: 'rateLimitExceeded', headers: { 'Retry-After': '7' }, path: /liveChat/ })
    const waits: number[] = []
    const abort = new AbortController()
    for await (const _ of streamChat(client, CHAT, {
      ...fast,
      signal: abort.signal,
      sleep: async (ms) => {
        waits.push(ms)
        abort.abort()
      },
    })) {
      // no messages
    }
    expect(waits[0]).toBeGreaterThanOrEqual(7000)
  })

  it('gives up after too many consecutive failures, rethrowing the last error', async () => {
    mock.failNext(10, 503, { path: /liveChat/ })
    const attempts: number[] = []
    await expect(take({ maxConsecutiveFailures: 3, onRetry: (i) => attempts.push(i.attempt) }, 1)).rejects.toThrow(/503/)
    expect(attempts).toEqual([1, 2, 3])
  })

  it('a success resets the failure count', async () => {
    mock.failNext(1, 503, { path: /liveChat/ })
    const messages = await take({ maxConsecutiveFailures: 1 }, 1, () => {
      mock.addMessage(CHAT, { text: 'a', id: 'm1' })
    })
    expect(messages).toHaveLength(1)
    // …then another single failure later is still tolerated
    mock.failNext(1, 503, { path: /liveChat/ })
    const more = await take({ maxConsecutiveFailures: 1 }, 2, () => mock.addMessage(CHAT, { text: 'b', id: 'm2' }))
    expect(more.map((m) => m.id)).toEqual(['m1', 'm2'])
  })

  it('stops with a typed error when the chat ends, after delivering what came before', async () => {
    mock.addMessage(CHAT, { text: 'last words', id: 'm1' })
    const seen: string[] = []
    const run = (async () => {
      for await (const m of streamChat(client, CHAT, fast)) {
        seen.push(m.id)
        mock.endChat(CHAT)
      }
    })()
    await expect(run).rejects.toThrow(YoutubeChatEndedError)
    expect(seen).toEqual(['m1'])
  })

  it('throws immediately for a chat that does not exist', async () => {
    const attempts = vi.fn()
    await expect(
      (async () => {
        for await (const _ of streamChat(client, 'chat-missing', { ...fast, onRetry: attempts })) {
          // none
        }
      })(),
    ).rejects.toThrow(/liveChatNotFound/)
    expect(attempts).not.toHaveBeenCalled()
  })

  it('throws immediately when access has been revoked', async () => {
    mock.expireAccessTokens()
    mock.revokeRefreshTokens()
    const attempts = vi.fn()
    await expect(
      (async () => {
        for await (const _ of streamChat(client, CHAT, { ...fast, onRetry: attempts })) {
          // none
        }
      })(),
    ).rejects.toThrow(YoutubeAuthError)
    expect(attempts).not.toHaveBeenCalled()
  })

  it('does not retry exhausted quota', async () => {
    mock.failNext(1, 403, { reason: 'quotaExceeded', path: /liveChat/ })
    const attempts = vi.fn()
    const err = await (async () => {
      for await (const _ of streamChat(client, CHAT, { ...fast, onRetry: attempts })) {
        // none
      }
    })().catch((e) => e)
    expect(err).toBeInstanceOf(YoutubeRateLimitError)
    expect(attempts).not.toHaveBeenCalled()
  })

  it('stops promptly when aborted, even in the middle of waiting', async () => {
    mock.pollingIntervalMillis = 10_000
    const abort = new AbortController()
    const started = Date.now()
    setTimeout(() => abort.abort(), 50)
    for await (const _ of streamChat(client, CHAT, { signal: abort.signal, minIntervalMs: 10_000, maxIntervalMs: 10_000 })) {
      // none
    }
    expect(Date.now() - started).toBeLessThan(1000)
  })
})

describe('BoundedSet', () => {
  it('reports duplicates and forgets the oldest entries beyond its capacity', () => {
    const set = new BoundedSet<string>(3)
    expect(['a', 'b', 'c'].map((v) => set.add(v))).toEqual([true, true, true])
    expect(set.add('a')).toBe(false)
    expect(set.add('d')).toBe(true) // evicts 'a'
    expect(set.size).toBe(3)
    expect(set.has('a')).toBe(false)
    expect(set.has('b')).toBe(true)
    expect(set.add('a')).toBe(true) // forgotten, so it counts as new again
  })
})

describe('MockYoutube bookkeeping used by end-to-end tests', () => {
  it('counts chat polls and empties the chats on reset', async () => {
    mock.addMessage(CHAT, { text: 'e4', id: 'm1' })
    await client.pollChat(CHAT)
    await client.pollChat(CHAT)
    expect(mock.chatPolls).toBe(2)
    mock.reset()
    expect(mock.chatPolls).toBe(0)
    expect((await client.pollChat(CHAT)).messages).toEqual([])
  })
})
