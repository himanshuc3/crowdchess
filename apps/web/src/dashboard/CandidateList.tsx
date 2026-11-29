import type { CandidateSummary } from '@crowdchess/contracts'
import { chaosOdds } from '@crowdchess/modes'
import { Empty, Progress, Table, Typography } from 'antd'
import { Pill } from '../components/Pill'
import { cssVar } from '../theme/tokens'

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
 * The moves viewers have proposed, numbered in the order they were first proposed, each with how
 * many viewers back it and its share of all backers. The move with the most support leads.
 */
export function CandidateList({ candidates, totalSubmissions, chosenUci, open, chaos = null }: CandidateListProps) {
  if (candidates.length === 0) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={open ? 'No proposals yet. Viewers can suggest a move in the chat.' : 'No proposals to show.'}
      />
    )
  }
  const top = Math.max(...candidates.map((c) => c.submissionCount))
  const leaders = candidates.filter((c) => c.submissionCount === top).length
  const odds = chaos ? chaosOdds(candidates, chaos.weighting) : []

  return (
    <Table<CandidateSummary>
      size="small"
      rowKey="candidateId"
      pagination={false}
      dataSource={candidates}
      rowClassName={(c) => (c.canonicalUci === chosenUci ? 'candidate-chosen' : '')}
      columns={[
        { title: '#', width: 44, render: (_, __, i) => <Typography.Text type="secondary">{i + 1}</Typography.Text> },
        {
          title: 'Move',
          dataIndex: 'san',
          render: (san: string, c) => (
            <span>
              <Typography.Text strong>{san}</Typography.Text>{' '}
              {c.canonicalUci === chosenUci ? (
                <Pill tone="success">Chosen</Pill>
              ) : chosenUci || chaos ? null : c.submissionCount === top ? (
                <Pill tone={leaders > 1 ? 'attention' : 'success'}>{leaders > 1 ? 'Tied' : 'Leading'}</Pill>
              ) : null}
            </span>
          ),
        },
        { title: 'Viewers', dataIndex: 'submissionCount', width: 80, align: 'right' },
        {
          title: chaos ? 'Chance' : 'Support',
          width: 150,
          render: (_, c, i) => {
            if (chaos) {
              const chance = Math.round(odds[i] * 100)
              return <Progress percent={chance} size="small" strokeColor={cssVar.action} aria-label={`${c.san}: ${chance}% chance of being picked`} />
            }
            const share = totalSubmissions > 0 ? Math.round((c.submissionCount / totalSubmissions) * 100) : 0
            return <Progress percent={share} size="small" strokeColor={cssVar.action} aria-label={`${c.san}: ${share}% of viewers`} />
          },
        },
      ]}
    />
  )
}
