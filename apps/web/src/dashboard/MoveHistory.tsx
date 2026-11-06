import { Empty, Table, Typography } from 'antd'

export interface MoveHistoryProps {
  /** Moves in standard notation, White's first. */
  moves: string[]
}

interface Row {
  number: number
  white: string
  black: string | null
}

/** The game so far, one row per full move, as on a score sheet. */
export function MoveHistory({ moves }: MoveHistoryProps) {
  if (moves.length === 0) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No moves yet." />

  const rows: Row[] = []
  for (let i = 0; i < moves.length; i += 2) rows.push({ number: i / 2 + 1, white: moves[i], black: moves[i + 1] ?? null })
  const last = moves.length - 1
  const bold = (text: string | null, index: number) => (text === null ? '' : index === last ? <Typography.Text strong data-testid="last-move">{text}</Typography.Text> : text)

  return (
    <Table<Row>
      size="small"
      rowKey="number"
      pagination={false}
      dataSource={rows}
      scroll={{ y: 280 }}
      columns={[
        { title: '#', dataIndex: 'number', width: 50 },
        { title: 'White', render: (_, r) => bold(r.white, (r.number - 1) * 2) },
        { title: 'Black', render: (_, r) => bold(r.black, (r.number - 1) * 2 + 1) },
      ]}
    />
  )
}
