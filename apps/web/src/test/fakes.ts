import type { SocketLike } from '../api/socket'

/** A WebSocket the test controls: nothing happens until the test says so. */
export class FakeSocket implements SocketLike {
  static instances: FakeSocket[] = []
  static reset() {
    FakeSocket.instances = []
  }
  static get last(): FakeSocket {
    const s = FakeSocket.instances.at(-1)
    if (!s) throw new Error('no socket was created')
    return s
  }

  onopen: SocketLike['onopen'] = null
  onmessage: SocketLike['onmessage'] = null
  onclose: SocketLike['onclose'] = null
  onerror: SocketLike['onerror'] = null
  sent: string[] = []
  closed = false

  constructor(readonly url: string) {
    FakeSocket.instances.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.closed = true
    // Real sockets report their own closing.
    queueMicrotask(() => this.onclose?.({ code: 1000 }))
  }

  // ─── what the server does ───
  open() {
    this.onopen?.({})
  }
  /** The server confirms the subscription. */
  subscribed(sessionId: string) {
    this.message({ event: 'subscribed', data: { sessionId } })
  }
  message(payload: unknown) {
    this.onmessage?.({ data: typeof payload === 'string' ? payload : JSON.stringify(payload) })
  }
  /** The connection drops. */
  drop(code = 1006) {
    this.onclose?.({ code })
  }
}

export const SESSION_ID = '550e8400-e29b-41d4-a716-446655440000'
export const ROUND_ID = '550e8400-e29b-41d4-a716-446655440020'
export const GAME_ID = '550e8400-e29b-41d4-a716-446655440010'
export const USER_ID = '550e8400-e29b-41d4-a716-446655440099'

export const sessionUpdated = (status: string) => ({ type: 'session.updated', sessionId: SESSION_ID, status, mode: 'DEMOCRACY' })
