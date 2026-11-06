import { backoffDelay, realSleep, type BackoffOptions } from './backoff.js'
import { LichessClient } from './client.js'
import { isFatal, LichessError } from './errors.js'
import {
  isFinishedStatus,
  normalizeGameEvent,
  normalizeIncomingEvent,
  type GameStreamEvent,
  type IncomingEvent,
} from './events.js'
import { parseNdjson } from './ndjson.js'

/**
 * What the rest of CrowdChess needs from a chess platform. Lichess is the only implementation;
 * keeping this interface small lets tests substitute a fake.
 */
export interface GameAdapter {
  /** The bot account this adapter plays as. */
  getAccount(): Promise<{ id: string; username: string }>
  /** Challenges and game start/finish notices for the bot account. Reconnects on its own. */
  streamIncomingEvents(signal?: AbortSignal): AsyncGenerator<IncomingEvent>
  acceptChallenge(challengeId: string): Promise<void>
  declineChallenge(challengeId: string, reason?: string): Promise<void>
  /**
   * State of one game. Starts with `gameFull`, reconnects on its own (each reconnect begins with a
   * fresh `gameFull`, so consumers resynchronise), and ends after the game is over.
   */
  streamGame(gameId: string, signal?: AbortSignal): AsyncGenerator<GameStreamEvent>
  /** UCI move, e.g. `e7e5` or `e7e8q`. */
  submitMove(gameId: string, uci: string): Promise<void>
  resign(gameId: string): Promise<void>
  abort(gameId: string): Promise<void>
}

export interface LichessGameAdapterOptions {
  /** Consecutive failed reconnects before giving up. Resets after any event arrives. */
  maxReconnects?: number
  backoff?: BackoffOptions
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Called when a stream drops and again before each reconnect; for logging and metrics. */
  onReconnect?: (info: { stream: string; attempt: number; delayMs: number; error?: unknown }) => void
  /** Called for a line that could not be understood; the stream continues. */
  onBadEvent?: (info: { stream: string; error: unknown }) => void
}

export class LichessGameAdapter implements GameAdapter {
  private readonly maxReconnects: number
  private readonly backoff: BackoffOptions
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  private readonly onReconnect: NonNullable<LichessGameAdapterOptions['onReconnect']>
  private readonly onBadEvent: NonNullable<LichessGameAdapterOptions['onBadEvent']>

  constructor(
    private readonly client: LichessClient,
    options: LichessGameAdapterOptions = {},
  ) {
    this.maxReconnects = options.maxReconnects ?? 10
    this.backoff = options.backoff ?? {}
    this.sleep = options.sleep ?? realSleep
    this.onReconnect = options.onReconnect ?? (() => {})
    this.onBadEvent = options.onBadEvent ?? (() => {})
  }

  getAccount() {
    return this.client.getAccount()
  }
  acceptChallenge(challengeId: string) {
    return this.client.acceptChallenge(challengeId)
  }
  declineChallenge(challengeId: string, reason?: string) {
    return this.client.declineChallenge(challengeId, reason)
  }
  submitMove(gameId: string, uci: string) {
    return this.client.submitMove(gameId, uci)
  }
  resign(gameId: string) {
    return this.client.resign(gameId)
  }
  abort(gameId: string) {
    return this.client.abort(gameId)
  }

  streamIncomingEvents(signal?: AbortSignal): AsyncGenerator<IncomingEvent> {
    return this.reconnecting<IncomingEvent>({
      name: 'events',
      signal,
      open: (s) => this.client.openEventStream(s),
      normalize: normalizeIncomingEvent,
      isLast: () => false, // the event stream never ends on its own
    })
  }

  streamGame(gameId: string, signal?: AbortSignal): AsyncGenerator<GameStreamEvent> {
    return this.reconnecting<GameStreamEvent>({
      name: `game:${gameId}`,
      signal,
      open: (s) => this.client.openGameStream(gameId, s),
      normalize: normalizeGameEvent,
      isLast: (e) => (e.type === 'gameFull' || e.type === 'gameState') && isFinishedStatus(e.status),
    })
  }

  /**
   * Opens a stream, yields normalized events, and reopens it with backoff when it ends or fails
   * (unless `isLast` says the stream is complete, or the signal aborts). Auth and not-found
   * errors are thrown immediately since retrying cannot help.
   */
  private async *reconnecting<T>(args: {
    name: string
    signal?: AbortSignal
    open: (signal?: AbortSignal) => Promise<ReadableStream<Uint8Array>>
    normalize: (raw: unknown) => T | null
    isLast: (event: T) => boolean
  }): AsyncGenerator<T> {
    const { name, signal, open, normalize, isLast } = args
    let failures = 0

    while (!signal?.aborted) {
      let error: unknown
      try {
        const body = await open(signal)
        for await (const raw of parseNdjson(body)) {
          let event: T | null
          try {
            event = normalize(raw)
          } catch (err) {
            this.onBadEvent({ stream: name, error: err })
            continue
          }
          if (event === null) continue
          failures = 0
          yield event
          if (isLast(event)) return
        }
      } catch (err) {
        if (signal?.aborted) return
        if (isFatal(err)) throw err
        if (!(err instanceof LichessError) && !isStreamFailure(err)) throw err
        error = err
      }

      if (signal?.aborted) return
      failures++
      if (failures > this.maxReconnects) {
        throw error ?? new LichessError(`Stream ${name} kept closing; gave up after ${this.maxReconnects} reconnects`)
      }
      const delayMs = backoffDelay(failures, this.backoff)
      this.onReconnect({ stream: name, attempt: failures, delayMs, error })
      await this.sleep(delayMs, signal)
    }
  }
}

/** Failures of the underlying connection while reading (reset, premature close). */
function isStreamFailure(err: unknown): boolean {
  return err instanceof TypeError || (err instanceof Error && 'code' in err)
}
