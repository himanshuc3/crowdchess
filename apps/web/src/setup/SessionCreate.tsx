import type { Broadcast } from '@crowdchess/contracts'
import { Alert, Button, Descriptions, Space, Typography } from 'antd'
import { useState } from 'react'
import { ApiError } from '../api/client'
import { useCreateSession, useSessionControl } from '../hooks/useApi'
import { buildCreateRequest, MODES, type ModeConfigValues } from './config'

export interface SessionCreateProps {
  config: ModeConfigValues
  broadcast: Broadcast | null
  onBack: () => void
  /** Called once the session exists and has been started. */
  onDone: (sessionId: string) => void
}

/** Step 4: review, then create the session and start it. */
export function SessionCreate({ config, broadcast, onBack, onDone }: SessionCreateProps) {
  const create = useCreateSession()
  // Once created, a retry must only start the existing session, never create a second one.
  const [createdId, setCreatedId] = useState<string | null>(null)
  const control = useSessionControl()
  const [error, setError] = useState<string | null>(null)

  const mode = MODES.find((m) => m.value === config.mode)!
  const busy = create.isPending || control.isPending

  async function run() {
    setError(null)
    try {
      let id = createdId
      if (!id) {
        const { session } = await create.mutateAsync(buildCreateRequest(config, broadcast))
        id = session.id
        setCreatedId(id)
      }
      await control.mutateAsync({ id, action: 'start' })
      onDone(id)
    } catch (err) {
      setError(
        err instanceof ApiError && err.issues?.length
          ? `${err.message}: ${err.issues.map((i) => `${i.path} ${i.message}`).join('; ')}`
          : (err as Error).message,
      )
    }
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Descriptions bordered size="small" column={1} style={{ maxWidth: 560 }}>
        <Descriptions.Item label="Mode">{mode.label}</Descriptions.Item>
        <Descriptions.Item label="Broadcast">{broadcast ? broadcast.title || broadcast.id : 'None: viewers cannot take part'}</Descriptions.Item>
        <Descriptions.Item label="Your Lichess account">{config.streamerLichessUsername}</Descriptions.Item>
        <Descriptions.Item label="Round length">{config.roundDurationSeconds} s (+{config.gracePeriodSeconds} s if nobody answers)</Descriptions.Item>
        {config.mode === 'CHAOS' ? (
          <Descriptions.Item label="Random pick">{config.chaosWeighting === 'WEIGHTED' ? 'Weighted by viewers (capped)' : 'Every move equally likely'}</Descriptions.Item>
        ) : (
          <Descriptions.Item label="Ties">{config.tieBreak === 'RANDOM' ? 'Picked at random' : 'The move proposed first'}</Descriptions.Item>
        )}
        <Descriptions.Item label="If nobody proposes">{config.endIfNoProposals ? 'End the session' : 'The bot plays its own move'}</Descriptions.Item>
      </Descriptions>

      <Typography.Paragraph style={{ marginBottom: 0 }}>
        After you start, challenge the CrowdChess bot on Lichess from <strong>{config.streamerLichessUsername}</strong>. The game begins when it accepts.
      </Typography.Paragraph>

      {error && (
        <Alert
          type="error"
          showIcon
          message={createdId ? 'The session was created but could not be started' : 'Could not create the session'}
          description={error}
        />
      )}

      <Space wrap>
        <Button onClick={onBack} disabled={busy || Boolean(createdId)}>
          Back
        </Button>
        <Button type="primary" loading={busy} onClick={run}>
          {createdId ? 'Try starting again' : 'Create and start'}
        </Button>
      </Space>
    </Space>
  )
}
