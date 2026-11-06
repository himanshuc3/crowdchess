import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { BroadcastSchema } from '@crowdchess/contracts'
import {
  RefreshingTokenProvider,
  YoutubeAuthError,
  YoutubeChatDisabledError,
  YoutubeChatEndedError,
  YoutubeChatNotFoundError,
  YoutubeClient,
  YoutubeOAuth,
  YoutubeRateLimitError,
  YoutubeServerError,
} from '../index.js'
import { MockYoutube } from '../testing/index.js'

let mock: MockYoutube
let client: YoutubeClient
let oauth: YoutubeOAuth

beforeEach(async () => {
  mock = await MockYoutube.start()
  oauth = new YoutubeOAuth({ clientId: mock.clientId, clientSecret: mock.clientSecret, redirectUri: 'http://x', tokenUrl: mock.tokenUrl })
  const tokens = await oauth.exchangeCode(mock.issueCode())
  client = new YoutubeClient({ tokens: new RefreshingTokenProvider(oauth, tokens.refreshToken, { initial: tokens }), baseUrl: mock.url })
})
afterEach(async () => {
  await mock.close()
})

describe('getChannelId / listBroadcasts', () => {
  it('returns the streamer’s channel id', async () => {
    expect(await client.getChannelId()).toBe(mock.channelId)
  })

  it('returns the channel’s id and display name', async () => {
    expect(await client.getChannel()).toEqual({ id: mock.channelId, title: mock.channelTitle })
  })

  it('lists broadcasts in the CrowdChess shape and maps lifecycle states', async () => {
    mock.addBroadcast({ id: 'b1', title: 'Chess night', lifeCycleStatus: 'live' })
    mock.addBroadcast({ id: 'b2', lifeCycleStatus: 'ready' })
    mock.addBroadcast({ id: 'b3', lifeCycleStatus: 'complete' })
    mock.addBroadcast({ id: 'b4', lifeCycleStatus: 'liveStarting', liveChatId: null })

    const broadcasts = await client.listBroadcasts()
    expect(broadcasts.map((b) => [b.id, b.status])).toEqual([['b1', 'active'], ['b2', 'upcoming'], ['b3', 'completed'], ['b4', 'active']])
    expect(broadcasts[0]).toMatchObject({ title: 'Chess night', liveChatId: 'chat-b1' })
    expect(broadcasts[3].liveChatId).toBeNull()
    for (const b of broadcasts) BroadcastSchema.parse(b)
  })

  it('returns an empty list when there are no broadcasts', async () => {
    expect(await client.listBroadcasts()).toEqual([])
  })
})

describe('pollChat', () => {
  it('returns only text messages, with id, author, text and time', async () => {
    mock.addBroadcast({ id: 'b1' })
    mock.addMessage('chat-b1', { text: 'e4', authorChannelId: 'UCa', authorDisplayName: 'Alice', id: 'm1' })
    mock.addMessage('chat-b1', { text: '', type: 'superChatEvent', id: 'm2' })
    mock.addMessage('chat-b1', { text: 'Nf3', authorChannelId: 'UCb', id: 'm3' })

    const page = await client.pollChat('chat-b1')
    expect(page.messages.map((m) => [m.id, m.authorChannelId, m.text])).toEqual([['m1', 'UCa', 'e4'], ['m3', 'UCb', 'Nf3']])
    expect(page.messages[0].authorDisplayName).toBe('Alice')
    expect(page.messages[0].publishedAt).toBeInstanceOf(Date)
    expect(page.pollingIntervalMillis).toBe(mock.pollingIntervalMillis)
  })

  it('uses the page token to return only newer messages', async () => {
    mock.addBroadcast({ id: 'b1' })
    mock.addMessage('chat-b1', { text: 'one', id: 'm1' })
    const first = await client.pollChat('chat-b1')
    mock.addMessage('chat-b1', { text: 'two', id: 'm2' })
    const second = await client.pollChat('chat-b1', first.nextPageToken)
    expect(second.messages.map((m) => m.id)).toEqual(['m2'])
    expect((await client.pollChat('chat-b1', second.nextPageToken)).messages).toEqual([])
  })
})

describe('errors', () => {
  it('maps the chat error reasons to typed errors', async () => {
    mock.addBroadcast({ id: 'ended' })
    mock.addBroadcast({ id: 'disabled' })
    mock.endChat('chat-ended')
    mock.disableChat('chat-disabled')
    await expect(client.pollChat('chat-ended')).rejects.toThrow(YoutubeChatEndedError)
    await expect(client.pollChat('chat-disabled')).rejects.toThrow(YoutubeChatDisabledError)
    await expect(client.pollChat('chat-unknown')).rejects.toThrow(YoutubeChatNotFoundError)
  })

  it('distinguishes a rate limit from exhausted quota', async () => {
    mock.addBroadcast({ id: 'b1' })
    mock.failNext(1, 403, { reason: 'rateLimitExceeded', headers: { 'Retry-After': '4' } })
    const limited = await client.pollChat('chat-b1').catch((e) => e)
    expect(limited).toBeInstanceOf(YoutubeRateLimitError)
    expect(limited).toMatchObject({ quotaExhausted: false, retryAfterMs: 4000 })

    mock.failNext(1, 403, { reason: 'quotaExceeded' })
    const quota = await client.pollChat('chat-b1').catch((e) => e)
    expect(quota).toMatchObject({ quotaExhausted: true })
    expect(quota.retryAfterMs).toBeGreaterThan(60_000 - 1)
  })

  it('maps 5xx to a server error and other 403s to auth errors', async () => {
    mock.addBroadcast({ id: 'b1' })
    mock.failNext(1, 503)
    await expect(client.pollChat('chat-b1')).rejects.toThrow(YoutubeServerError)
    mock.failNext(1, 403, { reason: 'insufficientPermissions' })
    await expect(client.listBroadcasts()).rejects.toThrow(YoutubeAuthError)
  })

  it('refreshes the access token once when the API answers 401, then succeeds', async () => {
    mock.expireAccessTokens()
    const issued = mock.issuedAccessTokens
    expect(await client.getChannelId()).toBe(mock.channelId)
    expect(mock.issuedAccessTokens).toBe(issued + 1)
  })

  it('does not loop on 401 when refresh cannot help', async () => {
    mock.expireAccessTokens()
    mock.revokeRefreshTokens()
    await expect(client.getChannelId()).rejects.toThrow(YoutubeAuthError)
  })
})
