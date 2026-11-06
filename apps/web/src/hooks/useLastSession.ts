import { useCallback, useState } from 'react'

const KEY = 'crowdchess.lastSessionId'

/** Remembers the session last opened on this device, so the sidebar can link back to it. */
export function readLastSession(): string | null {
  try {
    return window.localStorage.getItem(KEY)
  } catch {
    return null // storage blocked (private window, site data cleared)
  }
}

export function rememberSession(id: string): void {
  try {
    window.localStorage.setItem(KEY, id)
  } catch {
    // not remembered; nothing else depends on it
  }
}

export function useLastSession(): [string | null, (id: string) => void] {
  const [id, setId] = useState<string | null>(readLastSession)
  const remember = useCallback((next: string) => {
    rememberSession(next)
    setId(next)
  }, [])
  return [id, remember]
}
