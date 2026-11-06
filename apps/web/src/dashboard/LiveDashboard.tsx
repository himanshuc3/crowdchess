import type { GetSessionResponse, WSEvent } from '@crowdchess/contracts'
import { Alert, Card, Col, Row, Typography } from 'antd'
import { useCallback, useEffect, useReducer } from 'react'
import type { SessionAction } from '../api/client'
import { ConnectionBadge } from '../components/ConnectionBadge'
import { useSessionControl } from '../hooks/useApi'
import { useSessionEvents } from '../hooks/useWebSocket'
import { CandidateList } from './CandidateList'
import { ChessBoardView } from './ChessBoardView'
import { HowToPlay } from './HowToPlay'
import { MoveHistory } from './MoveHistory'
import { RoundTimer } from './RoundTimer'
import { SessionControls } from './SessionControls'
import { dashboardReducer, initialState } from './state'

/** The live view of one session: board, round, candidates and controls, kept current by the event feed. */
export function LiveDashboard({ data, animateBoard = true }: { data: GetSessionResponse; animateBoard?: boolean }) {
  const [state, dispatch] = useReducer(dashboardReducer, data, initialState)
  const control = useSessionControl()

  // A fresh REST answer (for example after the page refetches) replaces what we derived.
  useEffect(() => dispatch({ type: 'loaded', data }), [data])

  const onEvent = useCallback((event: WSEvent) => dispatch({ type: 'event', event }), [])
  const { connection, rejection } = useSessionEvents(state.sessionId, onEvent)

  const { game, round } = state
  const streamerColor = game?.botColor === 'white' ? 'black' : 'white'
  const open = round?.status === 'OPEN'
  const leading = round?.candidates.length ? [...round.candidates].sort((a, b) => b.submissionCount - a.submissionCount)[0] : null

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <Typography.Title level={2} style={{ marginBottom: 4 }}>
            Live dashboard
          </Typography.Title>
          <Typography.Text type="secondary">{state.mode.replace('_', ' ').toLowerCase()} mode</Typography.Text>
        </div>
        <ConnectionBadge state={connection} />
      </div>

      {rejection && <Alert type="warning" showIcon message="Live updates unavailable" description={rejection} />}
      {connection === 'unauthorized' && <Alert type="warning" showIcon message="Live updates stopped" description="You were signed out. Sign in again to see the game live." />}

      <Row gutter={[24, 24]}>
        <Col xs={24} lg={13}>
          <Card title="Board" extra={game ? <Typography.Text type="secondary">{game.turn === game.botColor ? 'Viewers to move' : 'You to move'}</Typography.Text> : null}>
            {game ? (
              <ChessBoardView fen={game.fen} orientation={streamerColor} animate={animateBoard} highlight={open ? leading?.canonicalUci : (state.lastConfirmed?.uci ?? null)} />
            ) : (
              <Typography.Text type="secondary">The board appears when the game starts, after the bot accepts your challenge.</Typography.Text>
            )}
          </Card>
          <Card title="Moves" style={{ marginTop: 24 }}>
            <MoveHistory moves={game?.moveList ?? []} />
          </Card>
        </Col>

        <Col xs={24} lg={11}>
          <Card title="Session">
            <SessionControls
              status={state.status}
              pending={control.isPending ? (control.variables?.action ?? null) : null}
              error={control.isError ? control.error.message : null}
              onAction={(action: SessionAction) => control.mutate({ id: state.sessionId, action })}
            />
          </Card>
          <Card title="This round" style={{ marginTop: 24 }}>
            <RoundTimer round={round} />
            <div style={{ marginTop: 16 }}>
              <CandidateList candidates={round?.candidates ?? []} totalSubmissions={round?.totalSubmissions ?? 0} chosenUci={open ? null : round?.selectedMove} open={Boolean(open)} />
            </div>
          </Card>
          <Card title="How viewers play" style={{ marginTop: 24 }}>
            <HowToPlay />
          </Card>
        </Col>
      </Row>
    </div>
  )
}
