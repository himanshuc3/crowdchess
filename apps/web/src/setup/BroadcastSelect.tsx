import { ReloadOutlined } from '@ant-design/icons'
import type { Broadcast } from '@crowdchess/contracts'
import { Alert, Button, Empty, Space, Spin, Table, Typography } from 'antd'
import { Pill, type Tone } from '../components/Pill'
import { ApiError } from '../api/client'
import { useBroadcasts } from '../hooks/useApi'

export interface BroadcastSelectProps {
  value: Broadcast | null
  onChange: (broadcast: Broadcast | null) => void
  onBack: () => void
  onNext: () => void
  /** The connection was lost or never made: go back to step 1. */
  onReconnect: () => void
}

const STATUS_TAG: Record<Broadcast['status'], { tone: Tone; text: string }> = {
  active: { tone: 'success', text: 'Live now' },
  upcoming: { tone: 'info', text: 'Upcoming' },
  completed: { tone: 'neutral', text: 'Ended' },
}

/** Step 2: choose the broadcast whose chat the audience will use. */
export function BroadcastSelect({ value, onChange, onBack, onNext, onReconnect }: BroadcastSelectProps) {
  const broadcasts = useBroadcasts(true)

  if (broadcasts.isPending) return <Spin tip="Loading your broadcasts…" style={{ display: 'block', padding: 24 }}><div /></Spin>

  if (broadcasts.isError) {
    const err = broadcasts.error
    const needsConnection = err instanceof ApiError && (err.status === 409 || err.status === 401)
    return (
      <Space direction="vertical" style={{ width: '100%' }}>
        <Alert
          type="error"
          showIcon
          message={needsConnection ? 'YouTube is not connected' : 'Could not load your broadcasts'}
          description={needsConnection ? 'Connect your channel again to continue.' : err.message}
        />
        <Space>
          <Button onClick={onBack}>Back</Button>
          {needsConnection ? (
            <Button type="primary" onClick={onReconnect}>
              Connect YouTube
            </Button>
          ) : (
            <Button type="primary" onClick={() => broadcasts.refetch()}>
              Try again
            </Button>
          )}
        </Space>
      </Space>
    )
  }

  const rows = broadcasts.data
  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <Typography.Text type="secondary">Pick the broadcast your viewers are watching. Only broadcasts with live chat can be used.</Typography.Text>
        <Button icon={<ReloadOutlined />} onClick={() => broadcasts.refetch()} loading={broadcasts.isFetching}>
          Refresh
        </Button>
      </div>

      <Table<Broadcast>
        rowKey="id"
        dataSource={rows}
        pagination={false}
        size="middle"
        locale={{
          emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No live or upcoming broadcasts. Start one in YouTube Studio, then press Refresh." />,
        }}
        rowSelection={{
          type: 'radio',
          selectedRowKeys: value ? [value.id] : [],
          onChange: (_, selected) => onChange(selected[0] ?? null),
          getCheckboxProps: (row) => ({ disabled: !row.liveChatId, 'aria-label': `Select ${row.title}` }),
        }}
        columns={[
          { title: 'Broadcast', dataIndex: 'title', render: (title: string, row) => <span>{title || row.id}{!row.liveChatId && <Typography.Text type="secondary"> — chat unavailable</Typography.Text>}</span> },
          { title: 'Status', dataIndex: 'status', width: 130, render: (s: Broadcast['status']) => <Pill tone={STATUS_TAG[s].tone} dot={s === 'active' ? 'live' : false}>{STATUS_TAG[s].text}</Pill> },
          {
            title: 'Starts',
            dataIndex: 'scheduledStartTime',
            width: 200,
            responsive: ['md'],
            render: (t: string | null) => (t ? new Date(t).toLocaleString() : '—'),
          },
        ]}
      />

      <Space wrap>
        <Button onClick={onBack}>Back</Button>
        <Button type="primary" disabled={!value} onClick={onNext}>
          Continue
        </Button>
        <Button
          type="link"
          onClick={() => {
            onChange(null)
            onNext()
          }}
        >
          Continue without a broadcast
        </Button>
      </Space>
    </Space>
  )
}
