import { Link } from 'react-router-dom'
import { ToneBadge } from '@/components/ToneBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { statusInfo } from '@/dashboard/status'
import { useSession, useSessions } from '@/hooks/useApi'
import { cn } from '@/lib/utils'
import { useNow } from '@/dashboard/RoundTimer'
import { formatAgo, formatClockTime, formatDuration, formatWhen, sessionTitle, splitSessions, type SessionListItem } from '@/sessions/summary'

/** The page after signing in: the session that is running, if any, and the ones before it. */
export function SessionsPage() {
  const sessions = useSessions()

  if (sessions.isPending) {
    return (
      <div role="status" aria-label="Loading your sessions" className="mx-auto grid max-w-3xl gap-4 pt-6">
        <div className="h-10 w-64 animate-pulse rounded-base bg-track" />
        <div className="h-36 animate-pulse rounded-base bg-track" />
        <div className="h-72 animate-pulse rounded-base bg-track" />
      </div>
    )
  }
  if (sessions.isError) {
    return (
      <Alert variant="destructive" className="mx-auto mt-6 max-w-3xl">
        <AlertTitle>Could not load your sessions</AlertTitle>
        <AlertDescription>{sessions.error.message}</AlertDescription>
      </Alert>
    )
  }

  const { live, others } = splitSessions(sessions.data)

  return (
    <div className="mx-auto grid max-w-3xl gap-8 pt-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-4xl font-bold tracking-tight">Your sessions</h1>
      </div>

      {live ? <LiveSession session={live} /> : <NoSession hasHistory={sessions.data.length > 0} />}

      {others.length > 0 && (
        <section aria-labelledby="past-sessions" className="grid gap-3">
          <h2 id="past-sessions" className="text-sm font-medium text-muted-foreground">
            Past sessions
          </h2>
          <Card className="gap-0 bg-secondary-background py-0">
            <ul className="m-0 list-none p-0">
              {others.map((s) => (
                <PastSession key={s.id} session={s} />
              ))}
            </ul>
          </Card>
        </section>
      )}
    </div>
  )
}

/** The running session, with what is happening in it now (read from the same endpoint the dashboard uses). */
function LiveSession({ session }: { session: SessionListItem }) {
  const detail = useSession(session.id)
  const info = statusInfo(session.status)
  const game = detail.data?.game ?? null
  const round = detail.data?.round ?? null
  const voting = round?.status === 'OPEN'
  const streamerColor = game ? (game.botColor === 'white' ? 'Black' : 'White') : null
  const move = game ? Math.floor(game.moveList.length / 2) + 1 : null
  const votes = round?.totalSubmissions ?? 0
  const now = useNow(session.startedAt ? 1000 : null)

  return (
    <Card data-testid="live-session" className="flex-row flex-wrap items-center justify-between gap-6 border-chart-1 bg-secondary-background px-6">
      <div className="grid min-w-0 gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <ToneBadge tone={info.tone} dot="live">
            {info.text}
          </ToneBadge>
          <span className="text-sm text-muted-foreground tabular-nums">
            {session.startedAt ? `Session running ${formatClockTime(now - new Date(session.startedAt).getTime())}` : `Created ${formatAgo(session.createdAt)}`}
          </span>
        </div>
        <h2 className="font-display text-2xl font-bold tracking-tight">{sessionTitle(session)}</h2>
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          {streamerColor && (
            <span>
              You play <strong className="text-main">{streamerColor}</strong>
            </span>
          )}
          {move !== null && (
            <span>
              Move {move}
              {voting ? ' · Chat is voting' : ''}
            </span>
          )}
          {voting && (
            <span>
              {votes} {votes === 1 ? 'vote' : 'votes'} this turn
            </span>
          )}
        </p>
      </div>
      <Link to={`/dashboard/${session.id}`} className={cn(buttonVariants({ size: 'lg' }), 'bg-chart-1 font-semibold')}>
        Open session
      </Link>
    </Card>
  )
}

function NoSession({ hasHistory }: { hasHistory: boolean }) {
  return (
    <Card data-testid="no-session" className="items-start gap-4 bg-secondary-background px-6">
      <div className="grid gap-1">
        <p className="text-sm text-muted-foreground">No session running</p>
        <h2 className="font-display text-2xl font-bold tracking-tight">{hasHistory ? 'Start another game with your chat' : 'Start your first game with your chat'}</h2>
      </div>
      <Link to="/setup" className={cn(buttonVariants({ size: 'lg' }), 'font-semibold')}>
        Start a new session
      </Link>
    </Card>
  )
}

function PastSession({ session }: { session: SessionListItem }) {
  const info = statusInfo(session.status)
  const duration = formatDuration(session.createdAt, session.endedAt)
  return (
    <li className="border-b border-border/30 last:border-b-0">
      <Link to={`/dashboard/${session.id}`} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-4 transition-colors hover:bg-track/50">
        <span className="grid gap-0.5">
          <span className="font-semibold">{sessionTitle(session)}</span>
          <span className="text-xs text-muted-foreground">{formatWhen(session.createdAt)}</span>
        </span>
        <span className="flex items-center gap-4">
          {duration && <span className="text-sm text-muted-foreground">{duration}</span>}
          <ToneBadge tone={info.tone}>{info.text}</ToneBadge>
        </span>
      </Link>
    </li>
  )
}
