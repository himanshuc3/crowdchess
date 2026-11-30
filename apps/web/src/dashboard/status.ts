import type { Tone } from '@/components/ToneBadge'

/** How a session status reads to the streamer, and which tone it gets. */
export const STATUS_INFO: Record<string, { text: string; tone: Tone; ended?: boolean }> = {
  DRAFT: { text: 'Not started', tone: 'neutral' },
  CONNECTING_YOUTUBE: { text: 'Connecting to YouTube', tone: 'info' },
  WAITING_FOR_LICHESS_CHALLENGE: { text: 'Waiting for your challenge on Lichess', tone: 'info' },
  GAME_READY: { text: 'Game starting', tone: 'info' },
  STREAMER_TURN: { text: 'Your move', tone: 'success' },
  AUDIENCE_TURN: { text: 'Viewers are choosing', tone: 'attention' },
  MOVE_SUBMITTING: { text: 'Sending the move', tone: 'attention' },
  PAUSED: { text: 'Paused', tone: 'warning' },
  COMPLETED: { text: 'Game over', tone: 'neutral', ended: true },
  ABORTED: { text: 'Stopped', tone: 'neutral', ended: true },
  FAILED: { text: 'Failed', tone: 'danger', ended: true },
}

export function statusInfo(status: string): { text: string; tone: Tone; ended: boolean } {
  const info = STATUS_INFO[status] ?? { text: status, tone: 'neutral' as Tone }
  return { ...info, ended: info.ended ?? false }
}
