import type { ListSessionsResponse } from '@crowdchess/contracts'
import { statusInfo } from '@/dashboard/status'

export type SessionListItem = ListSessionsResponse['sessions'][number]

const MODE_NAMES: Record<string, string> = { DEMOCRACY: 'Democracy', BATTLE_ROYALE: 'Battle Royale', CHAOS: 'Chaos' }

/** The mode in words. */
export const modeName = (mode: string) => MODE_NAMES[mode] ?? mode

/** What a session is called: its stream's title, or its mode when it had no stream. */
export const sessionTitle = (session: Pick<SessionListItem, 'mode' | 'youtubeBroadcastTitle'>) => session.youtubeBroadcastTitle?.trim() || `${modeName(session.mode)} session`

/** Still going, or waiting to go: anything that has not ended. */
export const isActive = (status: string) => !statusInfo(status).ended

/** The session to show as "running": the newest one that has not ended. The rest are listed below it. */
export function splitSessions(sessions: SessionListItem[]): { live: SessionListItem | null; others: SessionListItem[] } {
  const live = sessions.find((s) => isActive(s.status)) ?? null
  return { live, others: sessions.filter((s) => s !== live) }
}

/** `Nov 27, 19:02`, in the viewer's time zone. */
export function formatWhen(iso: string, locale = 'en'): string {
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

/** `42:18` or `1:05:09`: a running clock. */
export function formatClockTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
}

/** How long a finished session lasted: `under a minute`, `42 min`, `1 h 05 min`. */
export function formatDuration(startIso: string, endIso: string | null): string | null {
  if (!endIso) return null
  const minutes = Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000)
  if (minutes < 1) return 'under a minute'
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
}

/** `just now`, `12 min ago`, `3 h ago`, `2 days ago`. */
export function formatAgo(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`
  const days = Math.floor(minutes / (60 * 24))
  return `${days} ${days === 1 ? 'day' : 'days'} ago`
}
