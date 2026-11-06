/** How a session status reads to the streamer, and which colour it gets. */
export const STATUS_INFO: Record<string, { text: string; color: string; ended?: boolean }> = {
  DRAFT: { text: 'Not started', color: 'default' },
  CONNECTING_YOUTUBE: { text: 'Connecting to YouTube', color: 'processing' },
  WAITING_FOR_LICHESS_CHALLENGE: { text: 'Waiting for your challenge on Lichess', color: 'processing' },
  GAME_READY: { text: 'Game starting', color: 'processing' },
  STREAMER_TURN: { text: 'Your move', color: 'green' },
  AUDIENCE_TURN: { text: 'Viewers are choosing', color: 'gold' },
  MOVE_SUBMITTING: { text: 'Sending the move', color: 'gold' },
  PAUSED: { text: 'Paused', color: 'orange' },
  COMPLETED: { text: 'Game over', color: 'default', ended: true },
  ABORTED: { text: 'Stopped', color: 'default', ended: true },
  FAILED: { text: 'Failed', color: 'red', ended: true },
}

export function statusInfo(status: string): { text: string; color: string; ended: boolean } {
  const info = STATUS_INFO[status] ?? { text: status, color: 'default' }
  return { ...info, ended: info.ended ?? false }
}
