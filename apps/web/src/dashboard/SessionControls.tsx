import { PauseIcon, PlayIcon, SquareIcon } from 'lucide-react'
import type { SessionAction } from '@/api/client'
import { ToneBadge } from '@/components/ToneBadge'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { statusInfo } from './status'

export interface SessionControlsProps {
  status: string
  /** The action being sent, if one is in flight. */
  pending?: SessionAction | null
  error?: string | null
  onAction: (action: SessionAction) => void
}

/** Which of pause, resume, stop and start make sense in each status. */
export function availableActions(status: string): SessionAction[] {
  if (status === 'DRAFT') return ['start']
  if (status === 'PAUSED') return ['resume', 'stop']
  if (statusInfo(status).ended) return []
  return ['pause', 'stop']
}

/** The session's state in words, with a marker that pulses while it is running. */
export function SessionStatus({ status }: { status: string }) {
  const info = statusInfo(status)
  return (
    <ToneBadge tone={info.tone} dot={info.ended ? true : 'live'} className="px-3.5 py-1 text-sm" data-testid="session-status">
      {info.text}
    </ToneBadge>
  )
}

/** What the streamer can do about the session. Pausing and ending ask first; resuming and starting do not. */
export function SessionControls({ status, pending = null, error, onAction }: SessionControlsProps) {
  const actions = availableActions(status)
  const busy = pending !== null

  return (
    <div className="grid justify-items-end gap-3">
      {actions.length === 0 ? (
        <p className="text-sm text-muted-foreground">This session has ended.</p>
      ) : (
        <div className="flex flex-wrap justify-end gap-3">
          {actions.includes('start') && (
            <Button variant="default" disabled={busy} onClick={() => onAction('start')}>
              <PlayIcon aria-hidden="true" />
              {pending === 'start' ? 'Starting…' : 'Start'}
            </Button>
          )}
          {actions.includes('pause') && (
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="neutral" disabled={busy} />}>
                <PauseIcon aria-hidden="true" />
                {pending === 'pause' ? 'Pausing…' : 'Pause voting'}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Pause the session?</AlertDialogTitle>
                  <AlertDialogDescription>Viewers&rsquo; moves stop being collected. The game stays open on Lichess.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep going</AlertDialogCancel>
                  <AlertDialogAction onClick={() => onAction('pause')}>Pause</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          {actions.includes('resume') && (
            <Button variant="default" disabled={busy} onClick={() => onAction('resume')}>
              <PlayIcon aria-hidden="true" />
              {pending === 'resume' ? 'Resuming…' : 'Resume voting'}
            </Button>
          )}
          {actions.includes('stop') && (
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="neutral" className="text-danger" disabled={busy} />}>
                <SquareIcon aria-hidden="true" />
                {pending === 'stop' ? 'Ending…' : 'End session'}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>End the session?</AlertDialogTitle>
                  <AlertDialogDescription>This ends the session and the game on Lichess. It cannot be undone.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep going</AlertDialogCancel>
                  <AlertDialogAction onClick={() => onAction('stop')}>End session</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      )}

      {error && (
        <Alert variant="destructive" className="text-left">
          <AlertTitle>That did not work</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}
