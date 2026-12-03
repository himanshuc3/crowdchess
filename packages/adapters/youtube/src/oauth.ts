import { YoutubeAuthError, YoutubeNetworkError, YoutubeServerError } from './errors.js'

export const YOUTUBE_READONLY_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly'

export interface YoutubeTokens {
  accessToken: string
  /** Present on the first consent only; store it. */
  refreshToken: string
  expiresAt: Date
  scopes: string[]
  /** Present when the consent included `openid`: who signed in. Read it with `parseGoogleIdToken`. */
  idToken?: string
}

export interface OAuthOptions {
  clientId: string
  clientSecret: string
  redirectUri: string
  authUrl?: string
  tokenUrl?: string
  fetch?: typeof fetch
  now?: () => number
}

/** Google OAuth 2.0 (authorization-code flow with offline access) for the YouTube Data API. */
export class YoutubeOAuth {
  private readonly authUrl: string
  private readonly tokenUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number

  constructor(private readonly options: OAuthOptions) {
    this.authUrl = options.authUrl ?? 'https://accounts.google.com/o/oauth2/v2/auth'
    this.tokenUrl = options.tokenUrl ?? 'https://oauth2.googleapis.com/token'
    this.fetchImpl = options.fetch ?? fetch
    this.now = options.now ?? Date.now
  }

  /** The client id Google issued for this application (ID tokens must be addressed to it). */
  get clientId(): string {
    return this.options.clientId
  }

  /**
   * The consent-screen URL. `state` is the caller's CSRF token. By default it asks for read-only
   * YouTube access; sign-in passes the identity scopes too. The redirect URI must be the one the
   * code is later exchanged with.
   */
  authorizationUrl(state: string, options: { scopes?: readonly string[]; redirectUri?: string; prompt?: string } = {}): string {
    const url = new URL(this.authUrl)
    url.search = new URLSearchParams({
      client_id: this.options.clientId,
      redirect_uri: options.redirectUri ?? this.options.redirectUri,
      response_type: 'code',
      scope: (options.scopes ?? [YOUTUBE_READONLY_SCOPE]).join(' '),
      access_type: 'offline',
      prompt: options.prompt ?? 'consent', // without consent Google omits the refresh token on repeat consents
      include_granted_scopes: 'true',
      state,
    }).toString()
    return url.toString()
  }

  /** Trades the callback `code` for tokens. `redirectUri` must match the one in the consent URL. */
  async exchangeCode(code: string, options: { redirectUri?: string } = {}): Promise<YoutubeTokens> {
    const json = await this.post({
      grant_type: 'authorization_code',
      code,
      redirect_uri: options.redirectUri ?? this.options.redirectUri,
    })
    if (typeof json.refresh_token !== 'string') {
      throw new YoutubeAuthError('Google did not return a refresh token; the user must connect again')
    }
    return {
      accessToken: json.access_token as string,
      refreshToken: json.refresh_token,
      expiresAt: new Date(this.now() + Number(json.expires_in ?? 3600) * 1000),
      scopes: String(json.scope ?? '').split(' ').filter(Boolean),
      ...(typeof json.id_token === 'string' ? { idToken: json.id_token } : {}),
    }
  }

  /** A new access token from the stored refresh token. `invalid_grant` means the user revoked access. */
  async refresh(refreshToken: string): Promise<{ accessToken: string; expiresAt: Date }> {
    const json = await this.post({ grant_type: 'refresh_token', refresh_token: refreshToken })
    return {
      accessToken: json.access_token as string,
      expiresAt: new Date(this.now() + Number(json.expires_in ?? 3600) * 1000),
    }
  }

  private async post(params: Record<string, string>): Promise<Record<string, unknown>> {
    let res: Response
    try {
      res = await this.fetchImpl(this.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.options.clientId,
          client_secret: this.options.clientSecret,
          ...params,
        }),
      })
    } catch (err) {
      throw new YoutubeNetworkError(`Token request failed: ${(err as Error).message}`, err)
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (res.ok) {
      if (typeof json.access_token !== 'string') throw new YoutubeAuthError('Token response had no access token')
      return json
    }
    // Never include the request (it carries secrets) or the codes in the message.
    const code = typeof json.error === 'string' ? json.error : `http_${res.status}`
    if (res.status >= 500) throw new YoutubeServerError(`Token endpoint error: ${code}`, res.status)
    throw new YoutubeAuthError(`Token endpoint rejected the request: ${code}`, res.status, code)
  }
}

export interface AccessTokenProvider {
  getAccessToken(): Promise<string>
  /** Forget the cached token, e.g. after the API answered 401. */
  invalidate(): void
}

/**
 * Keeps an access token fresh from a refresh token: reuses the cached one until shortly before it
 * expires, and shares one refresh between concurrent callers.
 */
export class RefreshingTokenProvider implements AccessTokenProvider {
  private cached?: { accessToken: string; expiresAt: number }
  private inflight?: Promise<string>
  private readonly now: () => number

  constructor(
    private readonly oauth: YoutubeOAuth,
    private readonly refreshToken: string,
    private readonly options: { skewMs?: number; now?: () => number; initial?: { accessToken: string; expiresAt: Date } } = {},
  ) {
    this.now = options.now ?? Date.now
    if (options.initial) this.cached = { accessToken: options.initial.accessToken, expiresAt: options.initial.expiresAt.getTime() }
  }

  async getAccessToken(): Promise<string> {
    const skew = this.options.skewMs ?? 60_000
    if (this.cached && this.cached.expiresAt - skew > this.now()) return this.cached.accessToken
    this.inflight ??= this.oauth
      .refresh(this.refreshToken)
      .then((t) => {
        this.cached = { accessToken: t.accessToken, expiresAt: t.expiresAt.getTime() }
        return t.accessToken
      })
      .finally(() => {
        this.inflight = undefined
      })
    return this.inflight
  }

  invalidate(): void {
    this.cached = undefined
  }
}
