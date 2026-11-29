import type { HTMLAttributes, ReactNode } from 'react'

/** The state tones the design tokens define (`--cc-<tone>-fg` / `--cc-<tone>-bg`). */
export type Tone = 'neutral' | 'info' | 'success' | 'attention' | 'warning' | 'danger'

export interface PillProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone
  /** A dot before the text. `live` makes it pulse (never under reduced motion). */
  dot?: boolean | 'live'
  icon?: ReactNode
  size?: 'md' | 'lg'
  children: ReactNode
}

/** A small label for a state: one look everywhere, coloured only by tone. Styles live in `global.css`. */
export function Pill({ tone = 'neutral', dot = false, icon, size = 'md', children, className, ...rest }: PillProps) {
  return (
    <span {...rest} className={['cc-pill', className].filter(Boolean).join(' ')} data-tone={tone} data-size={size} data-dot={dot === false ? undefined : dot === 'live' ? 'live' : 'on'}>
      {icon}
      {children}
    </span>
  )
}
