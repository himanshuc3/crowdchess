import { Typography } from 'antd'
import type { ReactNode } from 'react'

/** The title block every page starts with: an optional small label, the title, a line of context, and actions at the right. */
export function PageHeader({ eyebrow, title, description, extra }: { eyebrow?: ReactNode; title: ReactNode; description?: ReactNode; extra?: ReactNode }) {
  return (
    <div className="cc-page-head">
      <div>
        {eyebrow && <span className="cc-eyebrow">{eyebrow}</span>}
        <Typography.Title level={2}>{title}</Typography.Title>
        {description && (
          <Typography.Paragraph type="secondary" style={{ margin: 'var(--cc-space-1) 0 0' }}>
            {description}
          </Typography.Paragraph>
        )}
      </div>
      {extra}
    </div>
  )
}
