export interface RateLimitOptions {
  /** Attempts allowed per key within the window. */
  maxEvents: number
  windowMs: number
  now?: () => number
  /** Keys tracked before idle ones are swept, so memory stays bounded on long streams. */
  maxKeys?: number
}

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterMs: number }

/**
 * Sliding-window limiter: at most `maxEvents` per key in any `windowMs`. Rejected attempts are not
 * counted, so a viewer who waits out `retryAfterMs` can always try again.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>()
  private readonly now: () => number
  private readonly maxKeys: number

  constructor(private readonly options: RateLimitOptions) {
    if (options.maxEvents < 1 || options.windowMs < 1) throw new Error('maxEvents and windowMs must be positive')
    this.now = options.now ?? Date.now
    this.maxKeys = options.maxKeys ?? 10_000
  }

  /** Records an attempt for `key` if allowed. */
  check(key: string): RateLimitResult {
    const now = this.now()
    const cutoff = now - this.options.windowMs
    const recent = (this.hits.get(key) ?? []).filter((t) => t > cutoff)

    if (recent.length >= this.options.maxEvents) {
      this.hits.set(key, recent)
      return { allowed: false, retryAfterMs: recent[0] + this.options.windowMs - now }
    }
    recent.push(now)
    this.hits.set(key, recent)
    if (this.hits.size > this.maxKeys) this.sweep(cutoff)
    return { allowed: true }
  }

  /** Forgets everything, e.g. when a new round starts. */
  reset(): void {
    this.hits.clear()
  }

  get trackedKeys(): number {
    return this.hits.size
  }

  private sweep(cutoff: number): void {
    for (const [key, times] of this.hits) {
      if (times[times.length - 1] <= cutoff) this.hits.delete(key)
    }
  }
}
