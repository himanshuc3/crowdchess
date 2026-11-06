export class YoutubeError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly reason?: string,
  ) {
    super(message)
    this.name = new.target.name
  }
}

/** Credentials are missing, expired beyond refresh, revoked, or lack a scope. The user must reconnect. */
export class YoutubeAuthError extends YoutubeError {}

/** The broadcast's chat is turned off. Permanent. */
export class YoutubeChatDisabledError extends YoutubeError {}

/** The broadcast finished. Permanent: stop polling. */
export class YoutubeChatEndedError extends YoutubeError {}

/** No such chat (wrong id, or deleted). Permanent. */
export class YoutubeChatNotFoundError extends YoutubeError {}

/**
 * Too many requests, or the daily quota is spent. `quotaExhausted` quota does not recover for
 * hours, so callers should not keep hammering; plain rate limits clear after `retryAfterMs`.
 */
export class YoutubeRateLimitError extends YoutubeError {
  constructor(
    message: string,
    public readonly retryAfterMs: number,
    public readonly quotaExhausted: boolean,
    status?: number,
    reason?: string,
  ) {
    super(message, status, reason)
  }
}

/** 5xx from Google. Transient. */
export class YoutubeServerError extends YoutubeError {}

/** No response at all. Transient. */
export class YoutubeNetworkError extends YoutubeError {
  constructor(message: string, cause?: unknown) {
    super(message)
    this.cause = cause
  }
}

/** Errors where waiting and trying again can help. */
export function isTransient(err: unknown): boolean {
  return (
    err instanceof YoutubeServerError ||
    err instanceof YoutubeNetworkError ||
    (err instanceof YoutubeRateLimitError && !err.quotaExhausted)
  )
}
