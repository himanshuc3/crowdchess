import { InfoCircleOutlined } from '@ant-design/icons'
import type { GameMode } from '@crowdchess/contracts'
import { describeSelectionRule } from '@crowdchess/modes'
import { Tag, Tooltip } from 'antd'

export interface SelectionRuleProps {
  mode: string
  settings: { chaosWeighting: 'UNIFORM' | 'WEIGHTED'; tieBreak: 'RANDOM' | 'DETERMINISTIC' }
}

/** How the move gets chosen, stated plainly so the outcome never feels arbitrary. */
export function SelectionRule({ mode, settings }: SelectionRuleProps) {
  const { label, detail } = describeSelectionRule(mode as GameMode, settings)
  return (
    <Tooltip title={detail}>
      <Tag color={mode === 'CHAOS' ? 'purple' : 'green'} icon={<InfoCircleOutlined />} data-testid="selection-rule" style={{ cursor: 'help' }}>
        {label}
      </Tag>
    </Tooltip>
  )
}
