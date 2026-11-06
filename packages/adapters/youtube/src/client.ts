import type { Broadcast } from '@crowdchess/contracts'
import {
  YoutubeAuthError,
  YoutubeChatDisabledError,
  YoutubeChatEndedError,
  YoutubeChatNotFoundError,
  YoutubeError,
  YoutubeNetworkError,
  YoutubeRateLimitError,
  YoutubeServerError,
} from './errors.js'
import type { AccessTokenProvider } from './oauth.js'

export interface ChatMessage {
  /** YouTube's message id: the idempotency key. */
  id: string
  authorChannelId: string
  authorDisplayName: string
  text: string
  publishedAt: Date
}

export interface ChatPage {
  messages: ChatMessage[]
  nextPageToken: string | undefined
  /** How long YouTube asks us to wait before the next poll. */
  pollingIntervalMillis: number
}

export interface YoutubeClientOptions {
  tokens: AccessTokenProvider
  baseUrl?: string
  fetch?: typeof fetch
  /** Used when a rate-limit response carries no hint. */
  defaultRateLimitWaitMs?: number
}

/** The YouTube Data API v3 calls CrowdChess needs. One attempt each; retrying is the caller's choice. */
export class YoutubeClient {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly defaultRateLimitWaitMs: number

  constructor(private readonly options: YoutubeClientOptions) {
    this.baseUrl = (options.baseUrl ?? 'https://www.googleapis.com').replace(/\/+$/, '')
    this.fetchImpl = options.fetch ?? fetch
    this.defaultRateLimitWaitMs = options.defaultRateLimitWaitMs ?? 30_000
  }

  /** The authenticated user's channel: its id and display name. */
  async getChannel(): Promise<{ id: string; title: string }> {
    const json = await this.get('/youtube/v3/channels', { part: 'id,snippet', mine: 'true' })
    const item = (json.items as { id?: string; snippet?: { title?: string } }[] | undefined)?.[0]
    if (!item?.id) throw new YoutubeAuthError('The Google account has no YouTube channel')
    return { id: item.id, title: item.snippet?.title ?? '' }
  }

  /** The authenticated user's channel id. */
  async getChannelId(): Promise<string> {
    return (await this.getChannel()).id
  }

  /** The streamer's active and upcoming broadcasts. */
  async listBroadcasts(): Promise<Broadcast[]> {
    const json = await this.get('/youtube/v3/liveBroadcasts', {
      part: 'snippet,status',
      mine: 'true',
      maxResults: '25',
    })
    return ((json.items as RawBroadcast[] | undefined) ?? []).map(toBroadcast)
  }

  /** One poll of the live chat. Pass the previous `nextPageToken` to get only newer messages. */
  async pollChat(liveChatId: string, pageToken?: string): Promise<ChatPage> {
    const json = await this.get('/youtube/v3/liveChat/messages', {
      liveChatId,
      part: 'snippet,authorDetails',
      ...(pageToken ? { pageToken } : {}),
    })
    const messages: ChatMessage[] = []
    for (const item of (json.items as RawChatItem[] | undefined) ?? []) {
      if (item.snippet?.type !== 'textMessageEvent') continue // super chats, joins, deletions…
      const text = item.snippet.textMessageDetails?.messageText
      const authorChannelId = item.snippet.authorChannelId ?? item.authorDetails?.channelId
      if (!item.id || typeof text !== 'string' || !authorChannelId) continue
      messages.push({
        id: item.id,
        authorChannelId,
        authorDisplayName: item.authorDetails?.displayName ?? '',
        text,
        publishedAt: new Date(item.snippet.publishedAt ?? Date.now()),
      })
    }
    return {
      messages,
      nextPageToken: typeof json.nextPageToken === 'string' ? json.nextPageToken : undefined,
      pollingIntervalMillis: Number(json.pollingIntervalMillis ?? 5000),
    }
  }

  private async get(path: string, query: Record<string, string>, retriedAfter401 = false): Promise<Record<string, unknown>> {
    const token = await this.options.tokens.getAccessToken()
    const url = `${this.baseUrl}${path}?${new URLSearchParams(query)}`
    let res: Response
    try {
      res = await this.fetchImpl(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } })
    } catch (err) {
      throw new YoutubeNetworkError(`GET ${path} failed: ${(err as Error).message}`, err)
    }
    if (res.ok) return (await res.json()) as Record<string, unknown>

    if (res.status === 401 && !retriedAfter401) {
      // The access token may have been revoked or expired early; get a fresh one once.
      this.options.tokens.invalidate()
      return this.get(path, query, true)
    }
    throw await this.toError(path, res)
  }

  private async toError(path: string, res: Response): Promise<YoutubeError> {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; errors?: { reason?: string }[] } }
    const reason = body.error?.errors?.[0]?.reason
    const message = `GET ${path} -> ${res.status}${reason ? ` ${reason}` : ''}`
    switch (reason) {
      case 'liveChatDisabled':
        return new YoutubeChatDisabledError(message, res.status, reason)
      case 'liveChatEnded':
        return new YoutubeChatEndedError(message, res.status, reason)
      case 'liveChatNotFound':
        return new YoutubeChatNotFoundError(message, res.status, reason)
      case 'rateLimitExceeded':
      case 'userRateLimitExceeded':
        return new YoutubeRateLimitError(message, retryAfterMs(res) ?? this.defaultRateLimitWaitMs, false, res.status, reason)
      case 'quotaExceeded':
      case 'dailyLimitExceeded':
        // Daily quota resets at midnight Pacific; waiting a few seconds will not help.
        return new YoutubeRateLimitError(message, retryAfterMs(res) ?? 60 * 60_000, true, res.status, reason)
    }
    if (res.status === 404) return new YoutubeChatNotFoundError(message, res.status, reason)
    if (res.status === 429) return new YoutubeRateLimitError(message, retryAfterMs(res) ?? this.defaultRateLimitWaitMs, false, res.status)
    if (res.status === 401 || res.status === 403) return new YoutubeAuthError(message, res.status, reason)
    if (res.status >= 500) return new YoutubeServerError(message, res.status, reason)
    return new YoutubeError(message, res.status, reason)
  }
}

interface RawBroadcast {
  id?: string
  snippet?: { title?: string; liveChatId?: string; scheduledStartTime?: string }
  status?: { lifeCycleStatus?: string }
}

interface RawChatItem {
  id?: string
  snippet?: {
    type?: string
    authorChannelId?: string
    publishedAt?: string
    textMessageDetails?: { messageText?: string }
  }
  authorDetails?: { channelId?: string; displayName?: string }
}

/** Maps YouTube's lifecycle states onto the three CrowdChess cares about. */
function toBroadcast(raw: RawBroadcast): Broadcast {
  const life = raw.status?.lifeCycleStatus ?? ''
  const status = life === 'live' || life === 'liveStarting' ? 'active' : life === 'complete' || life === 'revoked' ? 'completed' : 'upcoming'
  return {
    id: raw.id ?? '',
    title: raw.snippet?.title ?? '',
    status,
    liveChatId: raw.snippet?.liveChatId ?? null,
    scheduledStartTime: raw.snippet?.scheduledStartTime ?? null,
  }
}

function retryAfterMs(res: Response): number | undefined {
  const header = res.headers.get('retry-after')
  const seconds = header === null ? NaN : Number(header)
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : undefined
}
