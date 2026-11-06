import { Alert, Skeleton } from 'antd'
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { ApiError } from '../api/client'
import { LiveDashboard } from '../dashboard/LiveDashboard'
import { useSession } from '../hooks/useApi'
import { rememberSession } from '../hooks/useLastSession'

/** Loads the session, then hands over to the live dashboard. */
export function DashboardPage() {
  const { sessionId } = useParams<{ sessionId: string }>()
  const session = useSession(sessionId)

  useEffect(() => {
    if (session.data && sessionId) rememberSession(sessionId)
  }, [session.data, sessionId])

  if (session.isPending) return <Skeleton active paragraph={{ rows: 6 }} />
  if (session.isError) {
    const err = session.error
    const notFound = err instanceof ApiError && err.status === 404
    const signedOut = err instanceof ApiError && err.unauthorized
    return (
      <Alert
        type="error"
        showIcon
        message={notFound ? 'Session not found' : signedOut ? 'You are signed out' : 'Could not load the session'}
        description={notFound ? 'It may belong to another account, or have been deleted.' : signedOut ? 'Sign in and try again.' : err.message}
      />
    )
  }
  return <LiveDashboard key={session.data.session.id} data={session.data} />
}
