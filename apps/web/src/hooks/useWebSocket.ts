import type { WSEvent } from '@crowdchess/contracts'
import { useEffect, useRef, useState } from 'react'
import { ReconnectingSocket, type ConnectionState, type ReconnectingSocketOptions } from '../api/socket'

/** The dashboard feed's address on the page's own origin (the dev server and production proxy `/ws`). */
export function defaultSocketUrl(): string {
  const { protocol, host } = window.location
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/ws`
}

export interface UseSessionEventsResult {
  connection: ConnectionState
  /** Why the server refused the subscription, when `connection` is `rejected`. */
  rejection: string | null
}

type Overrides = Partial<Pick<ReconnectingSocketOptions, 'createSocket' | 'baseDelayMs' | 'maxDelayMs' | 'jitter' | 'random'>> & { url?: string }

/**
 * Keeps a live connection to one session's event feed for as long as the component is mounted.
 *
 * `onEvent` may change on every render without reconnecting. Changing `sessionId` (or passing
 * `null`, which disconnects) re-subscribes. The hook reports the connection's state so the UI can
 * say whether what it shows is live.
 */
export function useSessionEvents(
  sessionId: string | null,
  onEvent: (event: WSEvent) => void,
  overrides: Overrides = {},
): UseSessionEventsResult {
  const [connection, setConnection] = useState<ConnectionState>('closed')
  const [rejection, setRejection] = useState<string | null>(null)
  const handler = useRef(onEvent)
  handler.current = onEvent
  const settings = useRef(overrides)
  settings.current = overrides

  useEffect(() => {
    if (!sessionId) {
      setConnection('closed')
      return
    }
    setRejection(null)
    const { url, ...rest } = settings.current
    const socket = new ReconnectingSocket({
      url: url ?? defaultSocketUrl(),
      sessionId,
      onEvent: (event) => handler.current(event),
      onStateChange: setConnection,
      onRejected: setRejection,
      ...rest,
    })
    socket.start()
    return () => socket.stop()
  }, [sessionId])

  return { connection, rejection }
}
