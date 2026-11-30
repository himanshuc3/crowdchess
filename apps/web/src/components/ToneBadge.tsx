import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { ComponentProps } from 'react'

/** The state tones in the theme (`--tone-*` in src/styles/neo.css). */
export type Tone = 'neutral' | 'info' | 'success' | 'attention' | 'warning' | 'danger'

const FILL: Record<Tone, string> = {
  neutral: 'bg-secondary-background text-foreground',
  info: 'bg-tone-info text-main-foreground',
  success: 'bg-tone-success text-main-foreground',
  attention: 'bg-tone-attention text-main-foreground',
  warning: 'bg-tone-warning text-main-foreground',
  danger: 'bg-tone-danger text-main-foreground',
}

/** A badge for a state, filled by tone. With `dot`, a small marker leads the text; `live` makes it pulse. */
export function ToneBadge({ tone = 'neutral', dot, className, children, ...props }: ComponentProps<typeof Badge> & { tone?: Tone; dot?: boolean | 'live' }) {
  return (
    <Badge {...props} className={cn('gap-1.5 px-3 py-1 text-xs font-semibold', FILL[tone], className)}>
      {dot && <span aria-hidden="true" className={cn('size-2 rounded-full bg-current', dot === 'live' && 'motion-safe:animate-pulse')} />}
      {children}
    </Badge>
  )
}
