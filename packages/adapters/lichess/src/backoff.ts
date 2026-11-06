export interface BackoffOptions {
  baseMs?: number
  maxMs?: number
  /** Fraction of the delay randomised either way, 0 to 1. */
  jitter?: number
}

/**
 * Exponential backoff: `base * 2^(attempt-1)` capped at `max`, with +/- jitter so many clients
 * restarting together do not reconnect in lockstep. `attempt` starts at 1.
 */
export function backoffDelay(
  attempt: number,
  { baseMs = 500, maxMs = 30_000, jitter = 0.2 }: BackoffOptions = {},
  random: () => number = Math.random,
): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1))
  const spread = exp * jitter * (random() * 2 - 1)
  return Math.max(0, Math.round(exp + spread))
}

export const realSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
