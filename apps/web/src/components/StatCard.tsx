import type { ReactNode } from 'react'

export interface StatCardProps {
  title: string
  value: ReactNode
  /** A small line under the value: what it is measured over. */
  hint?: ReactNode
  icon?: ReactNode
  'data-testid'?: string
}

/** One headline number: a title with an icon at the right, the value large beneath it, a line of context under that. */
export function StatCard({ title, value, hint, icon, ...rest }: StatCardProps) {
  return (
    <div className="cc-stat" data-testid={rest['data-testid']}>
      <div className="cc-stat-head">
        <span className="cc-stat-title">{title}</span>
        {icon && (
          <span className="cc-stat-icon" aria-hidden="true">
            {icon}
          </span>
        )}
      </div>
      <div className="cc-stat-value">{value}</div>
      {hint && <div className="cc-stat-hint">{hint}</div>}
    </div>
  )
}
