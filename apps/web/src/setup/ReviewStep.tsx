import type { Broadcast } from '@crowdchess/contracts'
import { describeSelectionRule } from '@crowdchess/modes'
import type { GameMode } from '@crowdchess/contracts'
import { useState } from 'react'
import { Chessboard } from 'react-chessboard'
import { ApiError } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useCreateSession, useSessionControl } from '@/hooks/useApi'
import { buildCreateRequest, MODES, type ModeConfigValues } from './config'

export interface ReviewStepProps {
  config: ModeConfigValues
  broadcast: Broadcast | null
  onBack: () => void
  onEdit: () => void
  /** Called once the session exists and has been started. */
  onDone: (sessionId: string) => void
}

const START_POSITION = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/** Step 3: read it all back, then create the session and start it. */
export function ReviewStep({ config, broadcast, onBack, onEdit, onDone }: ReviewStepProps) {
  const create = useCreateSession()
  // Once created, a retry must only start the existing session, never create a second one.
  const [createdId, setCreatedId] = useState<string | null>(null)
  const control = useSessionControl()
  const [error, setError] = useState<string | null>(null)
  const busy = create.isPending || control.isPending

  const mode = MODES.find((m) => m.value === config.mode)!
  const rule = describeSelectionRule(config.mode as GameMode, { chaosWeighting: config.chaosWeighting, tieBreak: config.tieBreak })

  async function run() {
    setError(null)
    try {
      let id = createdId
      if (!id) {
        const { session } = await create.mutateAsync(buildCreateRequest(config, broadcast))
        id = session.id
        setCreatedId(id)
      }
      await control.mutateAsync({ id, action: 'start' })
      onDone(id)
    } catch (err) {
      setError(err instanceof ApiError && err.issues?.length ? `${err.message}: ${err.issues.map((i) => `${i.path} ${i.message}`).join('; ')}` : (err as Error).message)
    }
  }

  const rows: [string, string][] = [
    ['Stream', broadcast ? broadcast.title || broadcast.id : 'None: viewers cannot take part'],
    ['Game mode', mode.label],
    ['Your Lichess account', config.streamerLichessUsername],
    ['Voting window', `${config.roundDurationSeconds} seconds (+${config.gracePeriodSeconds} s if nobody answers)`],
    [config.mode === 'CHAOS' ? 'Random pick' : 'Ties', rule.label],
    ['If nobody proposes', config.endIfNoProposals ? 'End the session' : 'The bot plays its own move'],
    ['Most different moves', String(config.maxCandidatesPerRound)],
  ]

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
      <section className="grid gap-5">
        <div>
          <h2 className="font-display text-2xl font-bold">Ready to play</h2>
          <p className="mt-2 max-w-xl text-muted-foreground">Check the setup, then start. You can pause voting or end the session at any time.</p>
        </div>

        <Card className="gap-0 bg-secondary-background py-0">
          <dl className="m-0 grid">
            {rows.map(([label, value]) => (
              <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-border/30 px-6 py-4 last:border-b-0">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="m-0 text-right font-bold">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <button type="button" onClick={onEdit} disabled={busy || Boolean(createdId)} className="w-fit text-sm font-semibold text-chart-1 underline underline-offset-4 disabled:opacity-50">
          Edit settings
        </button>

        <p className="text-sm text-muted-foreground">
          After you start, challenge the CrowdChess bot on Lichess from <strong className="text-foreground">{config.streamerLichessUsername}</strong>. The game begins when it accepts.
        </p>

        {error && (
          <Alert variant="destructive">
            <AlertTitle>{createdId ? 'The session was created but could not be started' : 'Could not create the session'}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </section>

      <div className="grid gap-4" aria-hidden="true">
        <div className="overflow-hidden rounded-base border-(length:--border-width) border-border shadow-shadow">
          <Chessboard
            options={{
              id: 'review-board',
              position: START_POSITION,
              allowDragging: false,
              allowDrawingArrows: false,
              showAnimations: false,
              showNotation: false,
              darkSquareStyle: { backgroundColor: 'var(--board-dark)' },
              lightSquareStyle: { backgroundColor: 'var(--board-light)' },
              boardStyle: { borderRadius: 0 },
            }}
          />
        </div>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t-(length:--border-width) border-border/30 pt-6 lg:col-span-2">
        <span className="text-sm text-muted-foreground">Step 3 of 3</span>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="neutral" size="lg" className="font-semibold" onClick={onBack} disabled={busy || Boolean(createdId)}>
            Back
          </Button>
          <Button size="lg" className="font-semibold" onClick={run} disabled={busy}>
            {busy ? 'Starting…' : createdId ? 'Try starting again' : 'Create and start'}
          </Button>
        </div>
      </footer>
    </div>
  )
}
