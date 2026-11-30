import type { CandidateSummary } from '@crowdchess/contracts'
import { chaosOdds } from '@crowdchess/modes'
import { ToneBadge } from '@/components/ToneBadge'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

export interface CandidateListProps {
  candidates: CandidateSummary[]
  totalSubmissions: number
  /** The move that was chosen, as UCI, once the round has closed. */
  chosenUci?: string | null
  /** Whether proposals are still being collected. */
  open: boolean
  /** In Chaos nobody "leads": each move has a chance of being picked, shown instead of its support. */
  chaos?: { weighting: 'UNIFORM' | 'WEIGHTED' } | null
}

/**
 * The moves viewers have proposed, in the order they were first proposed, each with how many viewers
 * back it and its share. The move with the most support leads; in Chaos the share is its chance of
 * being picked instead.
 */
export function CandidateList({ candidates, totalSubmissions, chosenUci, open, chaos = null }: CandidateListProps) {
  if (candidates.length === 0) {
    return <p className="text-sm text-muted-foreground">{open ? 'No proposals yet. Viewers can suggest a move in the chat.' : 'No proposals to show.'}</p>
  }
  const top = Math.max(...candidates.map((c) => c.submissionCount))
  const leaders = candidates.filter((c) => c.submissionCount === top).length
  const odds = chaos ? chaosOdds(candidates, chaos.weighting) : []

  return (
    <div>
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">{chaos ? 'Chance of being picked' : 'Support'}</p>
      <ul className="m-0 grid list-none gap-4 p-0">
        {candidates.map((c, i) => {
          const chosen = c.canonicalUci === chosenUci
          const share = chaos ? Math.round(odds[i] * 100) : totalSubmissions > 0 ? Math.round((c.submissionCount / totalSubmissions) * 100) : 0
          const leading = !chaos && !chosenUci && c.submissionCount === top
          return (
            <li key={c.candidateId} data-chosen={chosen || undefined}>
              <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <span className="flex items-center gap-2">
                  <span className="font-semibold">{c.san}</span>
                  {chosen ? <ToneBadge tone="success">Chosen</ToneBadge> : leading && <ToneBadge tone={leaders > 1 ? 'attention' : 'info'}>{leaders > 1 ? 'Tied' : 'Leading'}</ToneBadge>}
                </span>
                <span className="text-sm text-muted-foreground tabular-nums">
                  <span className="sr-only">Viewers: </span>
                  {c.submissionCount} · {share}%
                </span>
              </div>
              <Progress
                value={share}
                aria-label={chaos ? `${c.san}: ${share}% chance of being picked` : `${c.san}: ${share}% of viewers`}
                trackClassName="h-2 rounded-full border-0 bg-track"
                indicatorClassName={cn('rounded-full border-0', chosen || leading ? 'bg-chart-1' : 'bg-chart-2')}
              />
            </li>
          )
        })}
      </ul>
    </div>
  )
}
