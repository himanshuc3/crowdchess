import type { LeaderboardEntry } from '@crowdchess/contracts'
import { Empty, Table, Typography } from 'antd'

/** Battle Royale standings: rank, viewer and points. Viewers on equal points share a rank. */
export function Leaderboard({ entries }: { entries: LeaderboardEntry[] }) {
  if (entries.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No points yet. Viewers who propose the move that gets played earn 10 points." />
  }
  return (
    <Table<LeaderboardEntry>
      size="small"
      rowKey="viewerId"
      pagination={false}
      dataSource={entries}
      columns={[
        { title: 'Rank', dataIndex: 'rank', width: 64, render: (rank: number) => <Typography.Text strong={rank === 1}>{rank}</Typography.Text> },
        {
          title: 'Viewer',
          dataIndex: 'viewerDisplayName',
          ellipsis: true,
          render: (name: string, e) => <Typography.Text strong={e.rank === 1}>{name || 'Anonymous viewer'}</Typography.Text>,
        },
        { title: 'Points', dataIndex: 'points', width: 80, align: 'right', render: (p: number, e) => <Typography.Text strong={e.rank === 1}>{p}</Typography.Text> },
      ]}
    />
  )
}
