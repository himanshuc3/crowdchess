import { WSEventSchema, type WSEvent } from '@crowdchess/contracts'

export type ConnectionState =
  /** Opening the first connection. */
  | 'connecting'
  /** Connected and subscribed to the session: events are flowing. */
  | 'open'
  /** The connection dropped and a new one is scheduled or being opened. */
  | 'reconnecting'
  /** The server refused our credentials (close code 4401). Retrying cannot help. */
  | 'unauthorized'
  /** The server refused the subscription (not our session, or it does not exist) or the page's origin (4403). */
  | 'rejected'
  /** Stopped on purpose. */
  | 'closed'

/** The part of the browser WebSocket this class uses, so tests can supply a fake. */
export interface SocketLike {
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code: number }) => void) | null
  onerror: ((ev: unknown) => void) | null
  send(data: string): void
  close(): void
}

export const WS_CLOSE_UNAUTHORIZED = 4401
/** The server refused the page's origin (it is not one of the dashboard's addresses). Retrying cannot help. */
export const WS_CLOSE_FORBIDDEN_ORIGIN = 4403

export interface ReconnectingSocketOptions {
  url: string
  sessionId: string
  onEvent: (event: WSEvent) => void
  onStateChange?: (state: ConnectionState) => void
  /** Called with the server's reason when it refuses the subscription. */
  onRejected?: (message: string) => void
  /** Called for a frame that parses as JSON but is not a known event. */
  onUnknownMessage?: (message: unknown) => void
  createSocket?: (url: string) => SocketLike
  /** Delay before the first retry; doubles each time up to `maxDelayMs`. */
  baseDelayMs?: number
  maxDelayMs?: number
  /** Fraction of the delay randomised either way, so many dashboards do not reconnect in lockstep. */
  jitter?: number
  random?: () => number
}

/**
 * A WebSocket to the dashboard feed that stays connected.
 *
 * It subscribes to one session as soon as the socket opens and reports `open` only once the server
 * has confirmed the subscription. If the connection drops it reconnects with exponential backoff
 * and jitter, starting over from a short delay after any successful connection. Events are checked
 * against the shared schema; anything else is ignored. Reconnecting stops for good if the server
 * refuses our credentials or the subscription, or when `stop()` is called.
 */
export class ReconnectingSocket {
  private socket: SocketLike | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private attempt = 0
  private stopped = true
  private terminal: ConnectionState | null = null
  private current: ConnectionState = 'closed'

  constructor(private readonly options: ReconnectingSocketOptions) {}

  get state(): ConnectionState {
    return this.current
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.terminal = null
    this.attempt = 0
    this.connect('connecting')
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const socket = this.socket
    this.socket = null
    if (socket) {
      socket.onclose = null
      socket.onmessage = null
      socket.onopen = null
      socket.onerror = null
      socket.close()
    }
    this.setState('closed')
  }

  private connect(state: ConnectionState): void {
    this.setState(state)
    const socket = (this.options.createSocket ?? ((url) => new WebSocket(url) as unknown as SocketLike))(this.options.url)
    this.socket = socket

    socket.onopen = () => {
      socket.send(JSON.stringify({ event: 'subscribe', data: { sessionId: this.options.sessionId } }))
    }
    socket.onmessage = (ev) => this.handleMessage(socket, ev.data)
    socket.onerror = () => {
      // A close event always follows; reconnecting is decided there.
    }
    socket.onclose = (ev) => {
      if (this.socket !== socket) return
      this.socket = null
      if (this.stopped) return
      if (ev.code === WS_CLOSE_UNAUTHORIZED) return this.finish('unauthorized')
      if (ev.code === WS_CLOSE_FORBIDDEN_ORIGIN) {
        this.options.onRejected?.('The server does not accept live updates from this address. Open the dashboard from its usual address.')
        return this.finish('rejected')
      }
      if (this.terminal) return this.finish(this.terminal)
      this.scheduleReconnect()
    }
  }

  private handleMessage(socket: SocketLike, data: unknown): void {
    let message: unknown
    try {
      message = JSON.parse(String(data))
    } catch {
      return // not JSON: ignore
    }
    if (typeof message !== 'object' || message === null) return
    const m = message as { type?: unknown; event?: unknown; data?: { message?: unknown } }

    if (typeof m.type === 'string') {
      const parsed = WSEventSchema.safeParse(message)
      if (parsed.success) this.options.onEvent(parsed.data)
      else this.options.onUnknownMessage?.(message)
      return
    }
    if (m.event === 'subscribed') {
      this.attempt = 0
      this.setState('open')
    } else if (m.event === 'error') {
      this.terminal = 'rejected'
      this.options.onRejected?.(typeof m.data?.message === 'string' ? m.data.message : 'The server refused the subscription')
      socket.close()
    }
  }

  private scheduleReconnect(): void {
    this.attempt++
    const { baseDelayMs = 500, maxDelayMs = 15_000, jitter = 0.3, random = Math.random } = this.options
    const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (this.attempt - 1))
    const delay = Math.max(0, Math.round(exp + exp * jitter * (random() * 2 - 1)))
    this.setState('reconnecting')
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.stopped) this.connect('reconnecting')
    }, delay)
  }

  private finish(state: ConnectionState): void {
    this.stopped = true
    this.setState(state)
  }

  private setState(state: ConnectionState): void {
    if (state === this.current) return
    this.current = state
    this.options.onStateChange?.(state)
  }
}
