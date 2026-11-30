import type { GameMode } from '@crowdchess/contracts'
import { describeSelectionRule } from '@crowdchess/modes'
import { useRef, useState } from 'react'
import { ChoiceGroup } from '@/components/ChoiceGroup'
import { RangeField } from '@/components/RangeField'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { buildCreateRequest, defaultRoundSeconds, limits, LICHESS_USERNAME, MODES, type ModeConfigValues } from './config'

export interface ConfigureStepProps {
  initial: ModeConfigValues
  onBack: () => void
  onSubmit: (values: ModeConfigValues) => void
}

const Section = ({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) => (
  <section className="grid gap-4 border-b-(length:--border-width) border-border/30 px-6 py-6 last:border-b-0">
    <div>
      <h3 className="font-display text-lg font-bold">{title}</h3>
      {help && <p className="mt-1 text-sm text-muted-foreground">{help}</p>}
    </div>
    {children}
  </section>
)

/** Step 2: how viewers play. The options are the ones the server supports; the right-hand panel says what they mean in a game. */
export function ConfigureStep({ initial, onBack, onSubmit }: ConfigureStepProps) {
  const [values, setValues] = useState(initial)
  const [showErrors, setShowErrors] = useState(false)
  const previousMode = useRef(initial.mode)
  const set = <K extends keyof ModeConfigValues>(key: K, value: ModeConfigValues[K]) => setValues((v) => ({ ...v, [key]: value }))

  const changeMode = (mode: ModeConfigValues['mode']) =>
    setValues((v) => {
      // The round length moves to the new mode's usual one, unless the streamer already chose their own.
      const roundDurationSeconds = v.roundDurationSeconds === defaultRoundSeconds(previousMode.current) ? defaultRoundSeconds(mode) : v.roundDurationSeconds
      previousMode.current = mode
      return { ...v, mode, roundDurationSeconds }
    })

  const username = values.streamerLichessUsername.trim()
  const usernameError = !username ? 'Enter your Lichess username' : !LICHESS_USERNAME.test(username) ? 'Use 2 to 20 letters, digits, underscores or hyphens' : null
  const [formError, setFormError] = useState<string | null>(null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setShowErrors(true)
    if (usernameError) return
    try {
      buildCreateRequest(values, null) // the same check the server will make
    } catch {
      return setFormError('Some of these settings are not valid')
    }
    setFormError(null)
    onSubmit({ ...values, streamerLichessUsername: username })
  }

  return (
    <form onSubmit={submit} noValidate className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <Card className="gap-0 bg-secondary-background py-0">
        <Section title="Game mode" help="How the move is chosen.">
          <ChoiceGroup
            legend="Game mode"
            name="mode"
            stacked
            value={values.mode}
            onChange={changeMode}
            choices={MODES.map((m) => ({ value: m.value, label: m.label, description: m.description }))}
          />
        </Section>

        <Section title="Your Lichess username" help="Only a challenge from this account will be accepted.">
          <div className="grid gap-2">
            <label htmlFor="lichess-username" className="sr-only">
              Your Lichess username
            </label>
            <Input
              id="lichess-username"
              value={values.streamerLichessUsername}
              onChange={(e) => set('streamerLichessUsername', e.target.value)}
              placeholder="e.g. magnus_c"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={showErrors && Boolean(usernameError)}
              aria-describedby={showErrors && usernameError ? 'lichess-username-error' : undefined}
              className="max-w-sm"
            />
            {showErrors && usernameError && (
              <p id="lichess-username-error" role="alert" className="text-sm text-danger">
                {usernameError}
              </p>
            )}
          </div>
        </Section>

        <Section title="Timing">
          <RangeField
            label="Voting window"
            help="How long chat has to vote each turn."
            value={values.roundDurationSeconds}
            min={limits.roundDurationSeconds.min}
            max={limits.roundDurationSeconds.max}
            unit="s"
            onChange={(v) => set('roundDurationSeconds', v)}
          />
          <RangeField
            label="Extra time if nobody answers"
            help="Added once, only when no move was proposed."
            value={values.gracePeriodSeconds}
            min={limits.gracePeriodSeconds.min}
            max={limits.gracePeriodSeconds.max}
            unit="s"
            onChange={(v) => set('gracePeriodSeconds', v)}
          />
        </Section>

        {values.mode === 'CHAOS' ? (
          <Section title="How the random pick works" help="Either way, a viewer repeating a message adds nothing.">
            <ChoiceGroup
              legend="How the random pick works"
              name="chaosWeighting"
              stacked
              value={values.chaosWeighting}
              onChange={(v) => set('chaosWeighting', v)}
              choices={[
                { value: 'UNIFORM', label: 'Every proposed move equally likely' },
                { value: 'WEIGHTED', label: 'Moves with more viewers behind them are likelier (up to 3 viewers each)' },
              ]}
            />
          </Section>
        ) : (
          <Section title="If moves are tied">
            <ChoiceGroup
              legend="If moves are tied"
              name="tieBreak"
              value={values.tieBreak}
              onChange={(v) => set('tieBreak', v)}
              choices={[
                { value: 'RANDOM', label: 'Pick one at random' },
                { value: 'DETERMINISTIC', label: 'Pick the one proposed first' },
              ]}
            />
          </Section>
        )}

        <Section title="If nobody proposes a move, even after the extra time" help={values.endIfNoProposals ? 'The session ends and the game on Lichess is abandoned.' : 'CrowdChess plays a move of its own so the game goes on.'}>
          <ChoiceGroup
            legend="If nobody proposes a move"
            name="noProposals"
            value={values.endIfNoProposals ? 'end' : 'play'}
            onChange={(v) => set('endIfNoProposals', v === 'end')}
            choices={[
              { value: 'play', label: 'Bot plays a move' },
              { value: 'end', label: 'End the session' },
            ]}
          />
        </Section>

        <Section title="Busy chat" help="Keeps the list of proposed moves readable.">
          <RangeField
            label="Most different moves in a round"
            value={values.maxCandidatesPerRound}
            min={limits.maxCandidatesPerRound.min}
            max={limits.maxCandidatesPerRound.max}
            onChange={(v) => set('maxCandidatesPerRound', v)}
          />
        </Section>
      </Card>

      <div className="grid gap-6 lg:sticky lg:top-6">
        <TurnPreview values={values} />
        <p className="text-sm text-muted-foreground">These settings cannot be changed once the session starts.</p>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t-(length:--border-width) border-border/30 pt-6 lg:col-span-2">
        <span className="text-sm text-muted-foreground">Step 2 of 3</span>
        <div className="flex flex-wrap items-center gap-3">
          {formError && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}
          <Button type="button" variant="neutral" size="lg" className="font-semibold" onClick={onBack}>
            Back
          </Button>
          <Button type="submit" size="lg" className="font-semibold">
            Continue
          </Button>
        </div>
      </footer>
    </form>
  )
}

/** The settings read back as what will happen on a turn. */
export function TurnPreview({ values }: { values: ModeConfigValues }) {
  const rule = describeSelectionRule(values.mode as GameMode, { chaosWeighting: values.chaosWeighting, tieBreak: values.tieBreak })
  const steps = [
    { tone: 'bg-chart-1', text: `Chat has ${values.roundDurationSeconds} seconds to vote. Moves are typed as Nf3, e2e4 or !move e4.` },
    { tone: 'bg-chart-1', text: rule.detail },
    { tone: 'bg-main', text: `If nobody proposes a move, ${values.gracePeriodSeconds} more seconds are added once. ${values.endIfNoProposals ? 'After that the session ends.' : 'After that CrowdChess plays a move of its own.'}` },
  ]
  return (
    <Card className="gap-4 bg-secondary-background">
      <CardHeader>
        <CardTitle className="text-xl">How each turn will go</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        <ol className="m-0 grid list-none gap-4 p-0">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start gap-3 text-sm leading-relaxed">
              <span aria-hidden="true" className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold text-main-foreground ${s.tone}`}>
                {i + 1}
              </span>
              {s.text}
            </li>
          ))}
        </ol>
        <p className="border-t-(length:--border-width) border-border/30 pt-4 text-sm text-muted-foreground">
          Rule: <strong className="text-foreground">{rule.label}</strong>
        </p>
      </CardContent>
    </Card>
  )
}
