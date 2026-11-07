import { Alert, Button } from 'antd'
import { useDashboard } from './DashboardStore'

/** Tells the streamer when what they see may be out of date, and why. Renders nothing when all is well. */
export function ConnectionAlert() {
  const { connection, rejection, resync, refresh } = useDashboard()

  if (connection === 'unauthorized') {
    return <Alert type="warning" showIcon message="Live updates stopped" description="You were signed out. Sign in again to see the game live." />
  }
  if (connection === 'rejected') {
    return <Alert type="warning" showIcon message="Live updates unavailable" description={rejection ?? 'The server would not send updates for this session.'} />
  }
  if (connection === 'reconnecting') {
    return (
      <Alert
        type="warning"
        showIcon
        message="Connection lost"
        description="Showing the last known state while we reconnect. It will refresh itself when the connection is back."
      />
    )
  }
  if (resync === 'failed') {
    return (
      <Alert
        type="warning"
        showIcon
        message="Could not refresh the dashboard"
        description="What you see may be out of date."
        action={<Button size="small" onClick={refresh}>Try again</Button>}
      />
    )
  }
  return null
}
