import type { ConnectionState } from '@/api/socket'
import { ToneBadge, type Tone } from '@/components/ToneBadge'

const LABELS: Record<ConnectionState, { tone: Tone; text: string; live?: boolean }> = {
  open: { tone: 'success', text: 'Live', live: true },
  connecting: { tone: 'info', text: 'Connecting…' },
  reconnecting: { tone: 'warning', text: 'Reconnecting…' },
  unauthorized: { tone: 'danger', text: 'Signed out' },
  rejected: { tone: 'danger', text: 'Session unavailable' },
  closed: { tone: 'neutral', text: 'Offline' },
}

/** Says whether what the page shows is live. */
export function ConnectionBadge({ state }: { state: ConnectionState }) {
  const { tone, text, live } = LABELS[state]
  return (
    <ToneBadge tone={tone} dot={live ? 'live' : true} data-testid="connection-badge" data-state={state}>
      {text}
    </ToneBadge>
  )
}
