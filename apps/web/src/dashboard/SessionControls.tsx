import { PauseCircleOutlined, PlayCircleOutlined, StopOutlined } from '@ant-design/icons'
import { Alert, Button, Popconfirm, Space, Typography } from 'antd'
import { Pill } from '../components/Pill'
import type { SessionAction } from '../api/client'
import { statusInfo } from './status'

export interface SessionControlsProps {
  status: string
  /** The action being sent, if one is in flight. */
  pending?: SessionAction | null
  error?: string | null
  onAction: (action: SessionAction) => void
}

/** Which of pause, resume, stop and start make sense in each status. */
export function availableActions(status: string): SessionAction[] {
  if (status === 'DRAFT') return ['start']
  if (status === 'PAUSED') return ['resume', 'stop']
  if (statusInfo(status).ended) return []
  return ['pause', 'stop']
}

/** The session's state and what the streamer can do about it. */
export function SessionControls({ status, pending = null, error, onAction }: SessionControlsProps) {
  const info = statusInfo(status)
  const actions = availableActions(status)
  const busy = pending !== null

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <div>
        <Pill tone={info.tone} dot={info.ended ? true : 'live'} size="lg" data-testid="session-status">
          {info.text}
        </Pill>
      </div>

      {actions.length === 0 ? (
        <Typography.Text type="secondary">This session has ended.</Typography.Text>
      ) : (
        <Space wrap>
          {actions.includes('start') && (
            <Button type="primary" icon={<PlayCircleOutlined />} loading={pending === 'start'} disabled={busy} onClick={() => onAction('start')}>
              Start
            </Button>
          )}
          {actions.includes('pause') && (
            <Popconfirm
              title="Pause the session?"
              description="Viewers' moves stop being collected. The game stays open on Lichess."
              okText="Pause"
              cancelText="Keep going"
              disabled={busy}
              onConfirm={() => onAction('pause')}
            >
              <Button icon={<PauseCircleOutlined />} loading={pending === 'pause'} disabled={busy}>
                Pause
              </Button>
            </Popconfirm>
          )}
          {actions.includes('resume') && (
            <Button type="primary" icon={<PlayCircleOutlined />} loading={pending === 'resume'} disabled={busy} onClick={() => onAction('resume')}>
              Resume
            </Button>
          )}
          {actions.includes('stop') && (
            <Popconfirm
              title="Stop the session?"
              description="This ends the session and the game on Lichess. It cannot be undone."
              okText="Stop session"
              okButtonProps={{ danger: true }}
              cancelText="Keep going"
              disabled={busy}
              onConfirm={() => onAction('stop')}
            >
              <Button danger icon={<StopOutlined />} loading={pending === 'stop'} disabled={busy}>
                Stop
              </Button>
            </Popconfirm>
          )}
        </Space>
      )}

      {error && <Alert type="error" showIcon message="That did not work" description={error} />}
    </Space>
  )
}
