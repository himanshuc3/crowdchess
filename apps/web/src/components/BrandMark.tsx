import { cn } from '@/lib/utils'

/** The CrowdChess logo: four squares, two of them lit. Drawn from the theme colours. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('grid size-8 shrink-0 grid-cols-2 grid-rows-2 gap-[3px] rounded-base border-(length:--border-width) border-border bg-secondary-background p-[5px]', className)}>
      <i className="rounded-[2px] bg-main" />
      <i className="rounded-[2px] bg-chart-1" />
      <i className="rounded-[2px] bg-track" />
      <i className="rounded-[2px] bg-main" />
    </span>
  )
}

/** The mark with the product name. */
export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-3 font-display text-xl font-semibold tracking-tight', className)}>
      <BrandMark />
      CrowdChess
    </span>
  )
}
