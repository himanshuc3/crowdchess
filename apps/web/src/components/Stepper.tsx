import { CheckIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/** The steps of a flow, with the finished ones ticked and the current one ringed. */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol aria-label="Progress" className="m-0 flex list-none flex-wrap items-center gap-x-8 gap-y-3 p-0">
      {steps.map((label, i) => {
        const done = i < current
        const active = i === current
        return (
          <li key={label} aria-current={active ? 'step' : undefined} className="flex items-center gap-3">
            <span
              className={cn(
                'grid size-9 shrink-0 place-items-center rounded-full border-(length:--border-width) text-sm font-bold',
                done && 'border-main bg-main text-main-foreground',
                active && 'border-main text-main',
                !done && !active && 'border-border/40 text-muted-foreground',
              )}
            >
              {done ? <CheckIcon aria-label="Done" className="size-4" strokeWidth={3} /> : i + 1}
            </span>
            <span className={cn('text-base', active ? 'font-bold text-foreground' : done ? 'text-foreground' : 'text-muted-foreground')}>{label}</span>
          </li>
        )
      })}
    </ol>
  )
}
