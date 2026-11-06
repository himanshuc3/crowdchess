import { backoffDelay, realSleep, type BackoffOptions } from './backoff.js'
import {
  LichessAuthError,
  LichessError,
  LichessNetworkError,
  LichessNotFoundError,
  LichessRateLimitError,
  LichessRequestError,
  LichessServerError,
} from './errors.js'

export interface LichessClientOptions {
  token: string
  baseUrl?: string
  fetch?: typeof fetch
  /** Waits `ms`; replaced in tests. Resolves early when the signal aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Retries for 429, 5xx and network errors on plain requests. */
  maxRetries?: number
  backoff?: BackoffOptions
  /** Used when a 429 has no Retry-After header. Lichess asks for a full minute. */
  defaultRateLimitWaitMs?: number
}

export interface Account {
  id: string
  username: string
}

/** Thin HTTP client for the parts of the Lichess Bot API CrowdChess uses. */
export class LichessClient {
  readonly baseUrl: string
  private readonly token: string
  private readonly fetchImpl: typeof fetch
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  private readonly maxRetries: number
  private readonly backoff: BackoffOptions
  private readonly defaultRateLimitWaitMs: number

  constructor(options: LichessClientOptions) {
    if (!options.token) throw new LichessAuthError('A Lichess bot token is required')
    this.token = options.token
    this.baseUrl = (options.baseUrl ?? 'https://lichess.org').replace(/\/+$/, '')
    this.fetchImpl = options.fetch ?? fetch
    this.sleep = options.sleep ?? realSleep
    this.maxRetries = options.maxRetries ?? 3
    this.backoff = options.backoff ?? {}
    this.defaultRateLimitWaitMs = options.defaultRateLimitWaitMs ?? 60_000
  }

  /** The bot account the token belongs to. Doubles as a token check. */
  async getAccount(): Promise<Account> {
    const res = await this.send('GET', '/api/account')
    const json = (await res.json()) as { id: string; username: string }
    return { id: json.id, username: json.username }
  }

  async acceptChallenge(challengeId: string): Promise<void> {
    await this.post(`/api/challenge/${enc(challengeId)}/accept`)
  }

  async declineChallenge(challengeId: string, reason = 'generic'): Promise<void> {
    await this.post(`/api/challenge/${enc(challengeId)}/decline`, new URLSearchParams({ reason }))
  }

  /**
   * Plays a move (UCI, e.g. `e7e5`, `e7e8q`).
   * If a retry follows a request that actually succeeded, Lichess answers 400 ("not your turn"),
   * which surfaces as LichessRequestError; callers should confirm against the game stream.
   */
  async submitMove(gameId: string, uci: string): Promise<void> {
    await this.post(`/api/bot/game/${enc(gameId)}/move/${enc(uci)}`)
  }

  async resign(gameId: string): Promise<void> {
    await this.post(`/api/bot/game/${enc(gameId)}/resign`)
  }

  async abort(gameId: string): Promise<void> {
    await this.post(`/api/bot/game/${enc(gameId)}/abort`)
  }

  /** Opens `/api/stream/event` and returns the raw body. Not retried: see the adapter. */
  openEventStream(signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    return this.openStream('/api/stream/event', signal)
  }

  /** Opens `/api/bot/game/stream/{gameId}` and returns the raw body. */
  openGameStream(gameId: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    return this.openStream(`/api/bot/game/stream/${enc(gameId)}`, signal)
  }

  private async openStream(path: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const res = await this.attempt('GET', path, undefined, signal, { Accept: 'application/x-ndjson' })
    if (!res.body) throw new LichessNetworkError(`Empty response body for ${path}`)
    return res.body
  }

  private post(path: string, body?: URLSearchParams): Promise<Response> {
    return this.send('POST', path, body)
  }

  /** One request with retries for 429, 5xx and network failures. */
  private async send(method: string, path: string, body?: URLSearchParams): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.attempt(method, path, body)
      } catch (err) {
        if (attempt > this.maxRetries) throw err
        if (err instanceof LichessRateLimitError) {
          await this.sleep(err.retryAfterMs)
        } else if (err instanceof LichessServerError || err instanceof LichessNetworkError) {
          await this.sleep(backoffDelay(attempt, this.backoff))
        } else {
          throw err
        }
      }
    }
  }

  private async attempt(
    method: string,
    path: string,
    body?: URLSearchParams,
    signal?: AbortSignal,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    let res: Response
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, ...headers },
        body,
        signal,
      })
    } catch (err) {
      if (signal?.aborted) throw err
      throw new LichessNetworkError(`${method} ${path} failed: ${(err as Error).message}`, err)
    }
    if (res.ok) return res
    throw await this.toError(method, path, res)
  }

  private async toError(method: string, path: string, res: Response): Promise<LichessError> {
    const detail = await errorDetail(res)
    const message = `${method} ${path} -> ${res.status}${detail ? `: ${detail}` : ''}`
    switch (true) {
      case res.status === 401 || res.status === 403:
        return new LichessAuthError(message, res.status)
      case res.status === 404:
        return new LichessNotFoundError(message, res.status)
      case res.status === 429:
        return new LichessRateLimitError(message, retryAfterMs(res) ?? this.defaultRateLimitWaitMs)
      case res.status >= 500:
        return new LichessServerError(message, res.status)
      default:
        return new LichessRequestError(message, res.status)
    }
  }
}

const enc = encodeURIComponent

function retryAfterMs(res: Response): number | undefined {
  const header = res.headers.get('retry-after')
  if (!header) return undefined
  const seconds = Number(header)
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : undefined
}

async function errorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text()
    try {
      const json = JSON.parse(text) as { error?: unknown }
      if (typeof json.error === 'string') return json.error
    } catch {
      // not JSON
    }
    return text.slice(0, 200)
  } catch {
    return ''
  }
}
