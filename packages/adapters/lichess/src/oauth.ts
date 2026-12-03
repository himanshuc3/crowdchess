import { createHash, randomBytes } from 'node:crypto'
import { LichessClient, type Account } from './client.js'
import { LichessAuthError, LichessNetworkError, LichessServerError } from './errors.js'

export interface LichessOAuthOptions {
  /** Any identifier: Lichess needs no app registration. */
  clientId: string
  /** The page Lichess sends the browser back to, with `code` and `state`. */
  redirectUri: string
  /** Defaults to https://lichess.org (tests point it at the mock). */
  baseUrl?: string
  /** The consent page. Defaults to `${baseUrl}/oauth`. */
  authUrl?: string
  fetch?: typeof fetch
}

export interface Pkce {
  /** Kept on the server until the code is exchanged. */
  verifier: string
  /** BASE64URL(SHA256(verifier)), sent with the consent request. */
  challenge: string
}

/** A PKCE pair as Lichess requires (method S256). */
export function createPkce(): Pkce {
  const verifier = randomBytes(32).toString('base64url') // 43 characters
  return { verifier, challenge: pkceChallenge(verifier) }
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

/**
 * Lichess OAuth (authorization code with PKCE), used only to learn which Lichess account a person
 * controls: the code is exchanged for a token, the account is read with it, and the token is revoked
 * straight away. No scope is asked for, so the token could not do anything else anyway.
 */
export class LichessOAuth {
  private readonly baseUrl: string
  private readonly authUrl: string
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: LichessOAuthOptions) {
    this.baseUrl = (options.baseUrl ?? 'https://lichess.org').replace(/\/+$/, '')
    this.authUrl = options.authUrl ?? `${this.baseUrl}/oauth`
    this.fetchImpl = options.fetch ?? fetch
  }

  /** The consent-screen URL. `username` pre-fills the Lichess login form. */
  authorizationUrl(input: { state: string; challenge: string; username?: string }): string {
    const url = new URL(this.authUrl)
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.options.clientId,
      redirect_uri: this.options.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: input.challenge,
      state: input.state,
      ...(input.username ? { username: input.username } : {}),
    }).toString()
    return url.toString()
  }

  /** Exchanges the callback code, reads the account, and revokes the token. Returns the account. */
  async verifyAccount(code: string, verifier: string): Promise<Account> {
    const token = await this.exchangeCode(code, verifier)
    try {
      return await new LichessClient({ token, baseUrl: this.baseUrl, fetch: this.fetchImpl, maxRetries: 1 }).getAccount()
    } finally {
      await this.revoke(token).catch(() => {
        // The token can do nothing (no scope) and expires on its own; failing to revoke is not fatal.
      })
    }
  }

  private async exchangeCode(code: string, verifier: string): Promise<string> {
    const res = await this.request('POST', '/api/token', {
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: this.options.redirectUri,
        client_id: this.options.clientId,
      }),
    })
    const json = (await res.json().catch(() => ({}))) as { access_token?: unknown; error?: unknown }
    if (!res.ok || typeof json.access_token !== 'string') {
      // Never include the code or verifier in the message.
      const reason = typeof json.error === 'string' ? json.error : `http_${res.status}`
      if (res.status >= 500) throw new LichessServerError(`Lichess token endpoint error: ${reason}`, res.status)
      throw new LichessAuthError(`Lichess did not accept the authorization: ${reason}`, res.status)
    }
    return json.access_token
  }

  private async revoke(token: string): Promise<void> {
    await this.request('DELETE', '/api/token', { headers: { Authorization: `Bearer ${token}` } })
  }

  private async request(method: string, path: string, init: { body?: URLSearchParams; headers?: Record<string, string> }): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, { method, ...init })
    } catch (err) {
      throw new LichessNetworkError(`Lichess request failed: ${(err as Error).message}`, err)
    }
  }
}
