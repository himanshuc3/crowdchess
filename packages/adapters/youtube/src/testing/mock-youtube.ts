import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface MockYoutubeOptions {
  clientId?: string
  clientSecret?: string
  channelId?: string
  channelTitle?: string
  accessTtlSeconds?: number
  /** Sent as pollingIntervalMillis. Small by default so tests are quick. */
  pollingIntervalMillis?: number
}

export interface MockChatMessage {
  id: string
  authorChannelId: string
  authorDisplayName: string
  text: string
  type: string
  publishedAt: string
}

export interface MockGoogleIdentity {
  sub: string
  email?: string
  name?: string
}

interface MockBroadcast {
  id: string
  title: string
  lifeCycleStatus: string
  liveChatId: string | null
  scheduledStartTime: string
}

/**
 * An in-process stand-in for Google's OAuth token endpoint and the YouTube Data API.
 * One server serves both: the token endpoint is at `/token`, the API under `/youtube/v3`.
 */
export class MockYoutube {
  readonly clientId: string
  readonly clientSecret: string
  readonly channelId: string
  readonly channelTitle: string
  pollingIntervalMillis: number
  accessTtlSeconds: number
  broadcasts: MockBroadcast[] = []
  /** When true, a poll ignores the page token and returns the whole chat again (tests deduplication). */
  repeatWholeChat = false
  /** Every API request, as `METHOD path?query`. */
  readonly requests: string[] = []
  /** The `redirect_uri` of each code exchange (Google requires it to match the consent request). */
  readonly tokenRedirectUris: string[] = []

  readonly chats = new Map<string, { messages: MockChatMessage[]; state: 'live' | 'ended' | 'disabled' }>()
  /** code -> the Google account that signed in with it (null: a plain YouTube connection). */
  private readonly codes = new Map<string, MockGoogleIdentity | null>()
  private readonly refreshTokens = new Set<string>()
  private readonly accessTokens = new Map<string, number>() // token -> expiry ms
  private readonly failures: { status: number; reason?: string; headers?: Record<string, string>; path?: RegExp }[] = []
  private server!: Server
  private counter = 0

  private constructor(options: MockYoutubeOptions) {
    this.clientId = options.clientId ?? 'test-client.apps.example'
    this.clientSecret = options.clientSecret ?? 'test-client-secret'
    this.channelId = options.channelId ?? 'UCstreamer'
    this.channelTitle = options.channelTitle ?? 'Streamer Channel'
    this.accessTtlSeconds = options.accessTtlSeconds ?? 3600
    this.pollingIntervalMillis = options.pollingIntervalMillis ?? 10
  }

  static async start(options: MockYoutubeOptions = {}): Promise<MockYoutube> {
    const mock = new MockYoutube(options)
    mock.server = createServer((req, res) => void mock.handle(req, res))
    await new Promise<void>((resolve) => mock.server.listen(0, '127.0.0.1', resolve))
    return mock
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }
  get tokenUrl(): string {
    return `${this.url}/token`
  }

  async close(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }

  // ─── Test controls ───

  /**
   * A one-time authorization code, as Google would put in the callback URL. With `identity` the
   * consent counts as a sign-in (`openid email profile` granted): exchanging the code also returns
   * an ID token for that Google account. It is unsigned, which is fine: our server only reads ID
   * tokens straight from the token endpoint.
   */
  issueCode(options: { identity?: MockGoogleIdentity } = {}): string {
    const code = `code-${randomBytes(6).toString('hex')}`
    this.codes.set(code, options.identity ?? null)
    return code
  }

  /** Makes the stored refresh token stop working, as if the user revoked access. */
  revokeRefreshTokens(): void {
    this.refreshTokens.clear()
  }

  /** Makes every issued access token invalid (they expired, or Google rotated them). */
  expireAccessTokens(): void {
    this.accessTokens.clear()
  }

  get issuedAccessTokens(): number {
    return this.counter
  }

  addBroadcast(b: Partial<MockBroadcast> & { id: string }): MockBroadcast {
    const full: MockBroadcast = {
      title: `Stream ${b.id}`,
      lifeCycleStatus: 'live',
      liveChatId: `chat-${b.id}`,
      scheduledStartTime: '2026-11-07T18:00:00Z',
      ...b,
    }
    this.broadcasts.push(full)
    if (full.liveChatId && !this.chats.has(full.liveChatId)) this.chats.set(full.liveChatId, { messages: [], state: 'live' })
    return full
  }

  addMessage(liveChatId: string, m: { text: string; authorChannelId?: string; id?: string; type?: string; authorDisplayName?: string }): MockChatMessage {
    const chat = this.mustChat(liveChatId)
    const message: MockChatMessage = {
      // Unique across runs, like real YouTube ids, so stale state elsewhere (caches) cannot collide.
      id: m.id ?? `msg-${randomBytes(6).toString('hex')}`,
      authorChannelId: m.authorChannelId ?? 'UCviewer1',
      authorDisplayName: m.authorDisplayName ?? 'Viewer',
      text: m.text,
      type: m.type ?? 'textMessageEvent',
      publishedAt: new Date().toISOString(),
    }
    chat.messages.push(message)
    return message
  }

  endChat(liveChatId: string): void {
    this.mustChat(liveChatId).state = 'ended'
  }
  disableChat(liveChatId: string): void {
    this.mustChat(liveChatId).state = 'disabled'
  }

  /** How many times a live chat has been polled so far. */
  get chatPolls(): number {
    return this.requests.filter((r) => r.includes('/liveChat/messages')).length
  }

  /** Empties every chat and the request log, ready for a new test. Broadcasts and credentials stay. */
  reset(): void {
    for (const chat of this.chats.values()) {
      chat.messages.length = 0
      chat.state = 'live'
    }
    this.requests.length = 0
    this.failures.length = 0
    this.repeatWholeChat = false
  }

  /** The next `count` matching API requests fail with this status/reason. */
  failNext(count: number, status: number, options: { reason?: string; headers?: Record<string, string>; path?: RegExp } = {}): void {
    for (let i = 0; i < count; i++) this.failures.push({ status, ...options })
  }

  /** Removes failures queued by `failNext` that have not fired yet. */
  clearFailures(): void {
    this.failures.length = 0
  }

  private mustChat(id: string) {
    const chat = this.chats.get(id)
    if (!chat) throw new Error(`No mock chat ${id}`)
    return chat
  }

  // ─── Server ───

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.url)
    const path = url.pathname
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      res.end(JSON.stringify(body))
    }
    const apiError = (status: number, reason: string) =>
      json(status, { error: { code: status, message: reason, errors: [{ reason, message: reason }] } })

    if (req.method === 'POST' && path === '/token') return this.handleToken(req, res, json)

    this.requests.push(`${req.method} ${path}${url.search}`)

    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const expiry = bearer ? this.accessTokens.get(bearer) : undefined
    if (!bearer || expiry === undefined || expiry <= Date.now()) return apiError(401, 'authError')

    const failureIndex = this.failures.findIndex((f) => !f.path || f.path.test(path))
    if (failureIndex >= 0) {
      const [f] = this.failures.splice(failureIndex, 1)
      if (f.reason) {
        res.writeHead(f.status, { 'Content-Type': 'application/json', ...f.headers })
        return void res.end(JSON.stringify({ error: { code: f.status, errors: [{ reason: f.reason }] } }))
      }
      return json(f.status, { error: { code: f.status, errors: [] } }, f.headers)
    }

    if (path === '/youtube/v3/channels') return json(200, { items: [{ id: this.channelId, snippet: { title: this.channelTitle } }] })

    if (path === '/youtube/v3/liveBroadcasts') {
      return json(200, {
        items: this.broadcasts.map((b) => ({
          id: b.id,
          snippet: { title: b.title, liveChatId: b.liveChatId ?? undefined, scheduledStartTime: b.scheduledStartTime },
          status: { lifeCycleStatus: b.lifeCycleStatus },
        })),
      })
    }

    if (path === '/youtube/v3/liveChat/messages') {
      const chat = this.chats.get(url.searchParams.get('liveChatId') ?? '')
      if (!chat) return apiError(404, 'liveChatNotFound')
      if (chat.state === 'ended') return apiError(403, 'liveChatEnded')
      if (chat.state === 'disabled') return apiError(403, 'liveChatDisabled')
      const from = this.repeatWholeChat ? 0 : Number(url.searchParams.get('pageToken') ?? 0)
      const items = chat.messages.slice(from).map((m) => ({
        id: m.id,
        snippet: {
          type: m.type,
          liveChatId: url.searchParams.get('liveChatId'),
          authorChannelId: m.authorChannelId,
          publishedAt: m.publishedAt,
          textMessageDetails: m.type === 'textMessageEvent' ? { messageText: m.text } : undefined,
        },
        authorDetails: { channelId: m.authorChannelId, displayName: m.authorDisplayName },
      }))
      return json(200, { items, nextPageToken: String(chat.messages.length), pollingIntervalMillis: this.pollingIntervalMillis })
    }

    return apiError(404, 'notFound')
  }

  /** An ID token as Google would return it (minus the signature). */
  private idToken(identity: MockGoogleIdentity): string {
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const now = Math.floor(Date.now() / 1000)
    const claims = { iss: 'https://accounts.google.com', aud: this.clientId, sub: identity.sub, email: identity.email, name: identity.name, iat: now, exp: now + 3600 }
    return `${part({ alg: 'none', typ: 'JWT' })}.${part(claims)}.mock-signature`
  }

  private async handleToken(req: IncomingMessage, res: ServerResponse, json: (s: number, b: unknown) => void): Promise<void> {
    let body = ''
    for await (const chunk of req) body += chunk
    const p = new URLSearchParams(body)
    if (p.get('client_id') !== this.clientId || p.get('client_secret') !== this.clientSecret) {
      return json(401, { error: 'invalid_client' })
    }
    const issue = () => {
      const token = `ya29.${randomBytes(8).toString('hex')}`
      this.accessTokens.set(token, Date.now() + this.accessTtlSeconds * 1000)
      this.counter++
      return token
    }
    if (p.get('grant_type') === 'authorization_code') {
      const code = p.get('code') ?? ''
      if (!this.codes.has(code)) return json(400, { error: 'invalid_grant', error_description: 'Bad Request' })
      const identity = this.codes.get(code) ?? null
      this.codes.delete(code)
      this.tokenRedirectUris.push(p.get('redirect_uri') ?? '')
      const refresh = `1//${randomBytes(8).toString('hex')}`
      this.refreshTokens.add(refresh)
      const youtube = 'https://www.googleapis.com/auth/youtube.readonly'
      return json(200, {
        access_token: issue(),
        refresh_token: refresh,
        expires_in: this.accessTtlSeconds,
        scope: identity ? `openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile ${youtube}` : youtube,
        token_type: 'Bearer',
        ...(identity ? { id_token: this.idToken(identity) } : {}),
      })
    }
    if (p.get('grant_type') === 'refresh_token') {
      if (!this.refreshTokens.has(p.get('refresh_token') ?? '')) return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })
      return json(200, { access_token: issue(), expires_in: this.accessTtlSeconds, token_type: 'Bearer' })
    }
    return json(400, { error: 'unsupported_grant_type' })
  }
}
