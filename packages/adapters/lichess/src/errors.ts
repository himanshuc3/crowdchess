/** Base class for everything this package throws. */
export class LichessError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message)
    this.name = new.target.name
  }
}

/** 401/403: the token is missing, invalid, expired or lacks the `bot:play` scope. Not retried. */
export class LichessAuthError extends LichessError {}

/** 404: unknown game or challenge (often: it already ended or was cancelled). Not retried. */
export class LichessNotFoundError extends LichessError {}

/** 429: Lichess asks us to stop. `retryAfterMs` honours Retry-After, defaulting to one minute. */
export class LichessRateLimitError extends LichessError {
  constructor(
    message: string,
    public readonly retryAfterMs: number,
  ) {
    super(message, 429)
  }
}

/** Any other 4xx, e.g. 400 for an illegal move or "not your turn". Not retried. */
export class LichessRequestError extends LichessError {}

/** 5xx from Lichess. Retried. */
export class LichessServerError extends LichessError {}

/** The request never produced a response (DNS, reset, timeout). Retried. */
export class LichessNetworkError extends LichessError {
  constructor(message: string, cause?: unknown) {
    super(message)
    this.cause = cause
  }
}

/** A line of an NDJSON stream was not valid JSON. */
export class NdjsonParseError extends LichessError {
  constructor(public readonly line: string, cause?: unknown) {
    super(`Invalid NDJSON line: ${line.length > 80 ? `${line.slice(0, 80)}…` : line}`)
    this.cause = cause
  }
}

/** Errors that retrying cannot fix. */
export function isFatal(err: unknown): boolean {
  return (
    err instanceof LichessAuthError ||
    err instanceof LichessNotFoundError ||
    err instanceof LichessRequestError
  )
}
