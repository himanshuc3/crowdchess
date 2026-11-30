import { useParams } from 'react-router-dom'
import { ApiError } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { LiveDashboard } from '@/dashboard/LiveDashboard'
import { useSession } from '@/hooks/useApi'

/** Loads the session, then hands over to the live dashboard. */
export function DashboardPage() {
  const { sessionId } = useParams<{ sessionId: string }>()
  const session = useSession(sessionId)

  if (session.isPending) {
    return (
      <div role="status" aria-label="Loading the session" className="grid gap-4 pt-4">
        <div className="h-10 w-72 animate-pulse rounded-base bg-track" />
        <div className="h-96 animate-pulse rounded-base bg-track" />
      </div>
    )
  }
  if (session.isError) {
    const err = session.error
    const notFound = err instanceof ApiError && err.status === 404
    const signedOut = err instanceof ApiError && err.unauthorized
    return (
      <Alert variant="destructive" className="mt-4">
        <AlertTitle>{notFound ? 'Session not found' : signedOut ? 'You are signed out' : 'Could not load the session'}</AlertTitle>
        <AlertDescription>{notFound ? 'It may belong to another account, or have been deleted.' : signedOut ? 'Sign in and try again.' : err.message}</AlertDescription>
      </Alert>
    )
  }
  return <LiveDashboard key={session.data.session.id} data={session.data} />
}
