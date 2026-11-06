import type { CandidateSummary } from '@crowdchess/contracts'
import { Empty, Progress, Table, Tag, Typography } from 'antd'
import { palette } from '../theme/theme'

export interface CandidateListProps {
  candidates: CandidateSummary[]
  totalSubmissions: number
  /** The move that was chosen, as UCI, once the round has closed. */
  chosenUci?: string | null
  /** Whether proposals are still being collected. */
  open: boolean
}

/**
 * The moves viewers have proposed, numbered in the order they were first proposed, each with how
 * many viewers back it and its share of all backers. The move with the most support leads.
 */
export function CandidateList({ candidates, totalSubmissions, chosenUci, open }: CandidateListProps) {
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
                <Tag color="green">Chosen</Tag>
              ) : chosenUci ? null : c.submissionCount === top ? (
                <Tag color={leaders > 1 ? 'gold' : 'green'}>{leaders > 1 ? 'Tied' : 'Leading'}</Tag>
              ) : null}
            </span>
          ),
        },
        { title: 'Viewers', dataIndex: 'submissionCount', width: 80, align: 'right' },
        {
          title: 'Support',
          width: 150,
          render: (_, c) => {
            const share = totalSubmissions > 0 ? Math.round((c.submissionCount / totalSubmissions) * 100) : 0
            return <Progress percent={share} size="small" strokeColor={palette.primary} aria-label={`${c.san}: ${share}% of viewers`} />
          },
        },
      ]}
    />
  )
}
