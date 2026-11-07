import type { GetSessionResponse, WSEvent } from '@crowdchess/contracts'
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import type { ConnectionState } from '../api/socket'
import { useSessionEvents, type UseSessionEventsResult } from '../hooks/useWebSocket'
import { dashboardReducer, initialState, type DashboardState } from './state'

export type ResyncState = 'idle' | 'loading' | 'failed'

export interface DashboardStore {
  state: DashboardState
  connection: ConnectionState
  rejection: string | null
  /** Whether the last attempt to refresh from the server worked. */
  resync: ResyncState
  /** Fetch the session again and rebuild the view from it. */
  refresh: () => void
}

const Context = createContext<DashboardStore | null>(null)

export function useDashboard(): DashboardStore {
  const store = useContext(Context)
  if (!store) throw new Error('useDashboard must be used inside <DashboardProvider>')
  return store
}

export interface DashboardProviderProps {
  /** What the page loaded. The store takes over from here and ignores later changes to this object. */
  data: GetSessionResponse
  children: ReactNode
  /** Where fresh state comes from. Defaults to the API; tests supply their own. */
  fetchSession?: (id: string) => Promise<GetSessionResponse>
  socket?: Parameters<typeof useSessionEvents>[2]
}

/**
 * One place that holds the dashboard's state and keeps it right.
 *
 * Events from the feed are folded in by `dashboardReducer`. The feed has no sequence numbers and a
 * dropped connection loses events, so whenever the connection (re)opens the store fetches the
 * session over REST and rebuilds from that. Events that arrive while that request is in flight are
 * kept and replayed on top of the answer, because the answer may have been computed before them.
 * If the refresh fails, the last known state stays on screen and `resync` says so.
 */
export function DashboardProvider({ data, children, fetchSession = (id) => api.getSession(id), socket }: DashboardProviderProps) {
  const [state, dispatch] = useReducer(dashboardReducer, data, initialState)
  const [resync, setResync] = useState<ResyncState>('idle')
  const sessionId = state.sessionId

  // Events seen while a refresh is in flight; null when none is.
  const pending = useRef<WSEvent[] | null>(null)
  const generation = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const onEvent = useCallback((event: WSEvent) => {
    pending.current?.push(event)
    dispatch({ type: 'event', event })
  }, [])

  const refresh = useCallback(() => {
    const mine = ++generation.current
    pending.current ??= [] // keep what was already caught since the feed opened
    setResync('loading')
    fetchSession(sessionId).then(
      (fresh) => {
        if (!mounted.current || mine !== generation.current) return // a newer refresh superseded this one
        const replay = pending.current ?? []
        pending.current = null
        dispatch({ type: 'loaded', data: fresh })
        for (const event of replay) dispatch({ type: 'event', event })
        setResync('idle')
      },
      () => {
        if (!mounted.current || mine !== generation.current) return
        pending.current = null // keep the state we have; events already applied stay applied
        setResync('failed')
      },
    )
  }, [fetchSession, sessionId])

  // Start catching events the instant the feed opens. Waiting for the refresh below to begin (it runs
  // in an effect, after the next render) leaves a gap in which an event would be applied, then
  // overwritten by an answer that was computed before it.
  const onConnectionChange = useCallback((s: ConnectionState) => {
    if (s === 'open') pending.current = []
    else if (s !== 'connecting') pending.current = null
  }, [])
  const feed: UseSessionEventsResult = useSessionEvents(sessionId, onEvent, { ...socket, onConnectionChange })

  // Every time the feed (re)opens, catch up: events may have been missed before it, or during a gap.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (feed.connection === 'open' && !wasOpen.current) refresh()
    wasOpen.current = feed.connection === 'open'
  }, [feed.connection, refresh])

  const value = useMemo<DashboardStore>(
    () => ({ state, connection: feed.connection, rejection: feed.rejection, resync, refresh }),
    [state, feed.connection, feed.rejection, resync, refresh],
  )
  return <Context.Provider value={value}>{children}</Context.Provider>
}
