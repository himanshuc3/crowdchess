import { InfoCircleOutlined } from '@ant-design/icons'
import type { GameMode } from '@crowdchess/contracts'
import { describeSelectionRule } from '@crowdchess/modes'
import { Tooltip } from 'antd'
import { Pill } from '../components/Pill'

export interface SelectionRuleProps {
  mode: string
  settings: { chaosWeighting: 'UNIFORM' | 'WEIGHTED'; tieBreak: 'RANDOM' | 'DETERMINISTIC' }
}

/** How the move gets chosen, stated plainly so the outcome never feels arbitrary. */
export function SelectionRule({ mode, settings }: SelectionRuleProps) {
  const { label, detail } = describeSelectionRule(mode as GameMode, settings)
  return (
    <Tooltip title={detail}>
      <Pill tone={mode === 'CHAOS' ? 'warning' : 'success'} icon={<InfoCircleOutlined />} data-testid="selection-rule" style={{ cursor: 'help' }}>
        {label}
      </Pill>
    </Tooltip>
  )
}
