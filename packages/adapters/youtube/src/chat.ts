import { isTransient, YoutubeRateLimitError } from './errors.js'
import type { ChatMessage, YoutubeClient } from './client.js'

/** A set that forgets its oldest entries once full, so memory stays bounded on long streams. */
export class BoundedSet<T> {
  private readonly items = new Set<T>()
  constructor(private readonly capacity: number) {}

  /** Adds `value`; returns false if it was already present. */
  add(value: T): boolean {
    if (this.items.has(value)) return false
    this.items.add(value)
    if (this.items.size > this.capacity) this.items.delete(this.items.values().next().value as T)
    return true
  }

  has(value: T): boolean {
    return this.items.has(value)
  }

  get size(): number {
    return this.items.size
  }
}

export interface ChatStreamOptions {
  signal?: AbortSignal
  /** Never poll faster than this, whatever YouTube suggests. */
  minIntervalMs?: number
  /** Never wait longer than this between polls because of a suggestion. */
  maxIntervalMs?: number
  /** Consecutive transient failures tolerated before giving up. */
  maxConsecutiveFailures?: number
  backoff?: { baseMs?: number; maxMs?: number }
  /** How many recent message ids to remember for deduplication. */
  dedupeCapacity?: number
  /** Ignore messages already in the chat when polling starts (they predate this session). */
  skipExisting?: boolean
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Called after each transient failure, before waiting. */
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void
}

/**
 * Follows a live chat and yields each text message once.
 *
 * - Honours YouTube's `pollingIntervalMillis` (within min/max bounds) and the page token.
 * - Drops message ids it has already yielded, so a repeated page or a token reset cannot cause
 *   duplicates.
 * - Retries transient errors (5xx, network, rate limits) with bounded exponential backoff, and
 *   gives up after `maxConsecutiveFailures`. Permanent ones (chat ended/disabled/not found, auth,
 *   exhausted quota) are thrown straight away for the caller to act on.
 */
export async function* streamChat(
  client: YoutubeClient,
  liveChatId: string,
  options: ChatStreamOptions = {},
): AsyncGenerator<ChatMessage> {
  const {
    signal,
    minIntervalMs = 1_000,
    maxIntervalMs = 30_000,
    maxConsecutiveFailures = 5,
    dedupeCapacity = 5_000,
    sleep = defaultSleep,
  } = options
  const seen = new BoundedSet<string>(dedupeCapacity)
  let pageToken: string | undefined
  let failures = 0
  let first = true

  while (!signal?.aborted) {
    let waitMs: number
    try {
      const page = await client.pollChat(liveChatId, pageToken)
      failures = 0
      pageToken = page.nextPageToken ?? pageToken
      for (const message of page.messages) {
        const fresh = seen.add(message.id)
        if (fresh && !(first && options.skipExisting)) yield message
        if (signal?.aborted) return
      }
      first = false
      waitMs = Math.min(maxIntervalMs, Math.max(minIntervalMs, page.pollingIntervalMillis))
    } catch (err) {
      if (signal?.aborted) return
      if (!isTransient(err)) throw err
      failures++
      if (failures > maxConsecutiveFailures) throw err
      const backoff = backoffMs(failures, options.backoff?.baseMs ?? 1_000, options.backoff?.maxMs ?? 30_000)
      waitMs = err instanceof YoutubeRateLimitError ? Math.max(backoff, err.retryAfterMs) : backoff
      options.onRetry?.({ attempt: failures, delayMs: waitMs, error: err })
    }
    await sleep(waitMs, signal)
  }
}

function backoffMs(attempt: number, baseMs: number, maxMs: number): number {
  return Math.min(maxMs, baseMs * 2 ** (attempt - 1))
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}
