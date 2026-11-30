import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useDashboard } from './DashboardStore'

function Notice({ title, children, action }: { title: string; children: string; action?: React.ReactNode }) {
  return (
    <Alert variant="warning">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
      {action && <div className="col-start-2 mt-2">{action}</div>}
    </Alert>
  )
}

/** Tells the streamer when what they see may be out of date, and why. Renders nothing when all is well. */
export function ConnectionAlert() {
  const { connection, rejection, resync, refresh } = useDashboard()

  if (connection === 'unauthorized') return <Notice title="Live updates stopped">You were signed out. Sign in again to see the game live.</Notice>
  if (connection === 'rejected') return <Notice title="Live updates unavailable">{rejection ?? 'The server would not send updates for this session.'}</Notice>
  if (connection === 'reconnecting') {
    return <Notice title="Connection lost">Showing the last known state while we reconnect. It will refresh itself when the connection is back.</Notice>
  }
  if (resync === 'failed') {
    return (
      <Notice
        title="Could not refresh the dashboard"
        action={
          <Button size="sm" variant="neutral" onClick={refresh}>
            Try again
          </Button>
        }
      >
        What you see may be out of date.
      </Notice>
    )
  }
  return null
}
