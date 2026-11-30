import type { GetSessionResponse } from '@crowdchess/contracts'
import type { SessionAction } from '@/api/client'
import { ConnectionBadge } from '@/components/ConnectionBadge'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useSessionControl } from '@/hooks/useApi'
import { cn } from '@/lib/utils'
import { formatClockTime } from '@/sessions/summary'
import { statusInfo } from './status'
import type { DashboardProviderProps } from './DashboardStore'
import { DashboardProvider, useDashboard } from './DashboardStore'
import { CandidateList } from './CandidateList'
import { ChallengeCard } from './ChallengeCard'
import { ChessBoardView } from './ChessBoardView'
import { ConnectionAlert } from './ConnectionAlert'
import { HowToPlay } from './HowToPlay'
import { lastMoveSquares } from './last-move'
import { Leaderboard } from './Leaderboard'
import { MoveHistory } from './MoveHistory'
import { formatClock, RoundTimer, useCountdown, useNow } from './RoundTimer'
import { SelectionRule } from './SelectionRule'
import { SessionControls, SessionStatus } from './SessionControls'

export interface LiveDashboardProps extends Pick<DashboardProviderProps, 'fetchSession' | 'socket'> {
  data: GetSessionResponse
  /** Slide pieces when the position changes. Tests turn this off (jsdom cannot measure the board). */
  animateBoard?: boolean
}

/** The live view of one session: board, round, candidates and controls, kept current by the dashboard store. */
export function LiveDashboard({ data, animateBoard = true, fetchSession, socket }: LiveDashboardProps) {
  return (
    <DashboardProvider data={data} fetchSession={fetchSession} socket={socket}>
      <DashboardView animateBoard={animateBoard} />
    </DashboardProvider>
  )
}

/** A small coloured square and a name: whose side this is. */
function Side({ label, color, tone }: { label: string; color: string; tone: 'bg-chart-1' | 'bg-main' }) {
  return (
    <span className="flex items-center gap-2 text-sm">
      <span aria-hidden="true" className={cn('size-2.5 rounded-[3px]', tone)} />
      <span className="font-semibold">{label}</span>
      <span className="text-muted-foreground">{color}</span>
    </span>
  )
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function DashboardView({ animateBoard }: { animateBoard: boolean }) {
  const { state, connection } = useDashboard()
  const control = useSessionControl()

  const { game, round } = state
  const streamerColor = game?.botColor === 'white' ? 'black' : 'white'
  const open = round?.status === 'OPEN'
  const left = useCountdown(open ? (round?.closesAt ?? null) : null)
  const leading = round?.candidates.length ? [...round.candidates].sort((a, b) => b.submissionCount - a.submissionCount)[0] : null
  const lastMove = game ? lastMoveSquares(game.moveList) : null
  const lastSan = game?.moveList.at(-1)
  const votes = round?.totalSubmissions ?? 0
  const running = !statusInfo(state.status).ended && state.startedAt
  const now = useNow(running ? 1000 : null)

  return (
    <div className="grid gap-6 pt-4">
      <ConnectionAlert />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <SessionStatus status={state.status} />
            <ConnectionBadge state={connection} />
            <span className="text-sm text-muted-foreground">{state.mode.replace('_', ' ').toLowerCase()} mode</span>
            {running && state.startedAt && <span className="text-sm text-muted-foreground tabular-nums">Session running {formatClockTime(now - new Date(state.startedAt).getTime())}</span>}
          </div>
          <h1 className="font-display text-4xl font-bold tracking-tight md:text-5xl">{state.title ?? 'Live dashboard'}</h1>
        </div>
        <SessionControls
          status={state.status}
          pending={control.isPending ? (control.variables?.action ?? null) : null}
          error={control.isError ? control.error.message : null}
          onAction={(action: SessionAction) => control.mutate({ id: state.sessionId, action })}
        />
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <section aria-label="Board" className="grid gap-3">
          {game && (
            <div className="flex items-center justify-between gap-3">
              <Side label="Chat" color={capitalise(game?.botColor ?? 'black')} tone="bg-chart-1" />
              <span className={cn('text-sm', open ? 'font-semibold text-chart-1' : 'text-muted-foreground')}>
                {open && left !== null ? `Voting · ${formatClock(left)} left` : game ? (game.turn === game.botColor ? 'Viewers to move' : 'You to move') : null}
              </span>
            </div>
          )}

          {game ? (
            <ChessBoardView
              fen={game.fen}
              orientation={streamerColor}
              animate={animateBoard}
              voting={Boolean(open)}
              lastMove={lastMove}
              highlight={open ? leading?.canonicalUci : (state.lastConfirmed?.uci ?? null)}
            />
          ) : state.status === 'WAITING_FOR_LICHESS_CHALLENGE' ? (
            <ChallengeCard streamerUsername={state.settings.streamerLichessUsername} />
          ) : (
            <div className="grid min-h-64 place-items-center rounded-base border-(length:--border-width) border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              The board appears when the game starts, after the bot accepts your challenge.
            </div>
          )}

          {game && (
            <div className="flex items-center justify-between gap-3">
              <Side label="You" color={capitalise(streamerColor)} tone="bg-main" />
              {lastSan && <span className="text-sm text-muted-foreground">Last move: {lastSan}</span>}
            </div>
          )}

          <Card data-testid="moves-panel" className="mt-3 gap-3 bg-secondary-background" size="sm">
            <CardHeader>
              <CardTitle className="text-base">Moves</CardTitle>
            </CardHeader>
            <CardContent>
              <MoveHistory moves={game?.moveList ?? []} />
            </CardContent>
          </Card>
        </section>

        <div className="grid gap-6">
          <Card data-testid="round-panel" className="bg-secondary-background">
            <CardHeader>
              <CardTitle className="text-xl">{open ? 'Chat is voting' : round ? 'Round over' : 'Waiting for a round'}</CardTitle>
              <CardDescription className="text-muted-foreground">
                {round ? `${votes} ${votes === 1 ? 'vote' : 'votes'} so far, one per viewer` : 'A round opens when it is the chat’s turn to move.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5">
              <RoundTimer round={round} totalSeconds={state.settings.roundDurationSeconds} />
              <CandidateList
                candidates={round?.candidates ?? []}
                totalSubmissions={votes}
                chosenUci={open ? null : round?.selectedMove}
                open={Boolean(open)}
                chaos={state.mode === 'CHAOS' ? { weighting: state.settings.chaosWeighting } : null}
              />
              <div className="border-t-(length:--border-width) border-border pt-4">
                <SelectionRule mode={state.mode} settings={state.settings} extra={<Badge variant="neutral">{state.settings.roundDurationSeconds}s window</Badge>} />
              </div>
            </CardContent>
          </Card>

          {state.mode === 'BATTLE_ROYALE' && (
            <Card data-testid="leaderboard" className="bg-secondary-background">
              <CardHeader>
                <CardTitle className="text-xl">Leaderboard</CardTitle>
              </CardHeader>
              <CardContent>
                <Leaderboard entries={state.leaderboard} />
              </CardContent>
            </Card>
          )}

          <Card className="bg-secondary-background">
            <CardHeader>
              <CardTitle className="text-xl">How viewers play</CardTitle>
            </CardHeader>
            <CardContent>
              <HowToPlay mode={state.mode} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
