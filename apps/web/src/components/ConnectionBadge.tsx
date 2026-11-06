import { Badge } from 'antd'
import type { ConnectionState } from '../api/socket'

const LABELS: Record<ConnectionState, { status: 'success' | 'processing' | 'warning' | 'error' | 'default'; text: string }> = {
  open: { status: 'success', text: 'Live' },
  connecting: { status: 'processing', text: 'Connecting…' },
  reconnecting: { status: 'warning', text: 'Reconnecting…' },
  unauthorized: { status: 'error', text: 'Signed out' },
  rejected: { status: 'error', text: 'Session unavailable' },
  closed: { status: 'default', text: 'Offline' },
}

/** Says whether what the page shows is live. */
export function ConnectionBadge({ state }: { state: ConnectionState }) {
  const { status, text } = LABELS[state]
  return <Badge status={status} text={text} data-testid="connection-badge" data-state={state} />
}
