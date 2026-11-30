import type { GameMode } from '@crowdchess/contracts'
import { describeSelectionRule } from '@crowdchess/modes'
import { InfoIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { ToneBadge } from '@/components/ToneBadge'

export interface SelectionRuleProps {
  mode: string
  settings: { chaosWeighting: 'UNIFORM' | 'WEIGHTED'; tieBreak: 'RANDOM' | 'DETERMINISTIC' }
  /** More chips to show in the same row, before the rule. */
  extra?: ReactNode
}

/** How the move gets chosen, stated plainly so the outcome never feels arbitrary: the rule as a badge, its detail beside it. */
export function SelectionRule({ mode, settings, extra }: SelectionRuleProps) {
  const { label, detail } = describeSelectionRule(mode as GameMode, settings)
  return (
    <div className="flex flex-wrap items-center gap-2">
      {extra}
      <ToneBadge tone="neutral" data-testid="selection-rule">
        <InfoIcon aria-hidden="true" />
        {label}
      </ToneBadge>
      <p className="basis-full text-sm text-muted-foreground">{detail}</p>
    </div>
  )
}
