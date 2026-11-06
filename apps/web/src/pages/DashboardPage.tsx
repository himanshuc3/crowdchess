import type { WSEvent } from '@crowdchess/contracts'
import { Alert, Card, Col, Descriptions, Empty, List, Row, Skeleton, Tag, Typography } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ApiError } from '../api/client'
import { ConnectionBadge } from '../components/ConnectionBadge'
import { useSession } from '../hooks/useApi'
import { rememberSession } from '../hooks/useLastSession'
import { useSessionEvents } from '../hooks/useWebSocket'

const MAX_EVENTS = 25

/** The live view of one session. This is the frame; the board, candidates and controls fill it in Task 18. */
export function DashboardPage() {
  const { sessionId } = useParams<{ sessionId: string }>()
  const session = useSession(sessionId)
  const [events, setEvents] = useState<WSEvent[]>([])

  const onEvent = useCallback((event: WSEvent) => setEvents((prev) => [event, ...prev].slice(0, MAX_EVENTS)), [])
  const { connection, rejection } = useSessionEvents(sessionId ?? null, onEvent)

  useEffect(() => {
    if (session.data && sessionId) rememberSession(sessionId)
  }, [session.data, sessionId])

  if (session.isPending) return <Skeleton active paragraph={{ rows: 6 }} />
  if (session.isError) {
    const err = session.error
    const notFound = err instanceof ApiError && err.status === 404
    const signedOut = err instanceof ApiError && err.unauthorized
    return (
      <Alert
        type="error"
        showIcon
        message={notFound ? 'Session not found' : signedOut ? 'You are signed out' : 'Could not load the session'}
        description={notFound ? 'It may belong to another account, or have been deleted.' : signedOut ? 'Sign in and try again.' : err.message}
      />
    )
  }

  const { session: s, game, round } = session.data
  // The newest session.updated event is fresher than what the page loaded with.
  const live = events.find((e) => e.type === 'session.updated')
  const status = live?.type === 'session.updated' ? live.status : s.status

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <Typography.Title level={2} style={{ marginBottom: 4 }}>
            Live dashboard
          </Typography.Title>
          <Typography.Text type="secondary">{s.mode.replace('_', ' ').toLowerCase()} mode</Typography.Text>
        </div>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          <Tag color="green" data-testid="session-status">
            {status}
          </Tag>
          <ConnectionBadge state={connection} />
        </div>
      </div>

      {rejection && <Alert type="warning" showIcon message="Live updates unavailable" description={rejection} />}
      {connection === 'unauthorized' && <Alert type="warning" showIcon message="Live updates stopped" description="You were signed out. Sign in again to see the game live." />}

      <Row gutter={[24, 24]}>
        <Col xs={24} lg={14}>
          <Card title="Game">
            {game ? (
              <Descriptions column={1} size="small">
                <Descriptions.Item label="Lichess game">{game.platformGameId ?? '—'}</Descriptions.Item>
                <Descriptions.Item label="Bot plays">{game.botColor}</Descriptions.Item>
                <Descriptions.Item label="Position">
                  <Typography.Text code style={{ wordBreak: 'break-all' }}>
                    {game.currentFen}
                  </Typography.Text>
                </Descriptions.Item>
              </Descriptions>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No game yet. It starts when the bot accepts your challenge." />
            )}
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card title="Current round">
            {round ? (
              <Descriptions column={1} size="small">
                <Descriptions.Item label="Status">{round.status}</Descriptions.Item>
                <Descriptions.Item label="Move number">{round.ply}</Descriptions.Item>
                <Descriptions.Item label="Chosen move">{round.selectedMove ?? '—'}</Descriptions.Item>
              </Descriptions>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No round has opened." />
            )}
          </Card>
        </Col>
      </Row>

      <Card title="Live events">
        {events.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Waiting for the first event." />
        ) : (
          <List
            size="small"
            dataSource={events}
            renderItem={(e) => (
              <List.Item>
                <Typography.Text code>{e.type}</Typography.Text>
              </List.Item>
            )}
          />
        )}
      </Card>
    </div>
  )
}
