import type { GetSessionResponse } from '@crowdchess/contracts'
import { BulbOutlined, HistoryOutlined, TeamOutlined } from '@ant-design/icons'
import { Card, Col, Row, Typography } from 'antd'
import { PageHeader } from '../components/PageHeader'
import { StatCard } from '../components/StatCard'
import { space } from '../theme/tokens'
import type { SessionAction } from '../api/client'
import { ConnectionBadge } from '../components/ConnectionBadge'
import { useSessionControl } from '../hooks/useApi'
import type { DashboardProviderProps } from './DashboardStore'
import { DashboardProvider, useDashboard } from './DashboardStore'
import { CandidateList } from './CandidateList'
import { ChessBoardView } from './ChessBoardView'
import { ConnectionAlert } from './ConnectionAlert'
import { HowToPlay } from './HowToPlay'
import { Leaderboard } from './Leaderboard'
import { MoveHistory } from './MoveHistory'
import { RoundTimer } from './RoundTimer'
import { SelectionRule } from './SelectionRule'
import { SessionControls } from './SessionControls'

export interface LiveDashboardProps extends Pick<DashboardProviderProps, 'fetchSession' | 'socket'> {
  data: GetSessionResponse
  /** Slide pieces when the position changes. Tests turn this off (jsdom cannot measure the board). */
  animateBoard?: boolean
}

/** The live view of one session: board, round, candidates and controls, kept current by the dashboard store. */
export function LiveDashboard({ data, animateBoard = true, fetchSession, socket }: LiveDashboardProps) {
  return (
    <DashboardProvider data={data} fetchSession={fetchSession} socket={socket}>
      <DashboardView animateBoard={animateBoard} />
    </DashboardProvider>
  )
}

function DashboardView({ animateBoard }: { animateBoard: boolean }) {
  const { state, connection } = useDashboard()
  const control = useSessionControl()

  const { game, round } = state
  const streamerColor = game?.botColor === 'white' ? 'black' : 'white'
  const open = round?.status === 'OPEN'
  const leading = round?.candidates.length ? [...round.candidates].sort((a, b) => b.submissionCount - a.submissionCount)[0] : null

  return (
    <div className="cc-page">
      <PageHeader eyebrow={`${state.mode.replace('_', ' ').toLowerCase()} mode`} title="Live dashboard" extra={<ConnectionBadge state={connection} />} />

      <ConnectionAlert />

      <div className="cc-stats">
        <StatCard title="Moves played" value={game?.moveList.length ?? 0} hint="in this game" icon={<HistoryOutlined />} />
        <StatCard title="Moves proposed" value={round?.candidates.length ?? 0} hint="in this round" icon={<BulbOutlined />} />
        <StatCard title="Viewers backing" value={round?.totalSubmissions ?? 0} hint="votes in this round" icon={<TeamOutlined />} />
      </div>

      <Row gutter={[space[5], space[5]]}>
        <Col xs={24} lg={13}>
          <Card title="Board" extra={game ? <Typography.Text type="secondary">{game.turn === game.botColor ? 'Viewers to move' : 'You to move'}</Typography.Text> : null}>
            {game ? (
              <ChessBoardView fen={game.fen} orientation={streamerColor} animate={animateBoard} highlight={open ? leading?.canonicalUci : (state.lastConfirmed?.uci ?? null)} />
            ) : (
              <Typography.Text type="secondary">The board appears when the game starts, after the bot accepts your challenge.</Typography.Text>
            )}
          </Card>
          <Card title="Moves" style={{ marginTop: 'var(--cc-space-5)' }}>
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
          <Card title="This round" style={{ marginTop: 'var(--cc-space-5)' }} extra={<SelectionRule mode={state.mode} settings={state.settings} />}>
            <RoundTimer round={round} />
            <div style={{ marginTop: 16 }}>
              <CandidateList candidates={round?.candidates ?? []} totalSubmissions={round?.totalSubmissions ?? 0} chosenUci={open ? null : round?.selectedMove} open={Boolean(open)} chaos={state.mode === 'CHAOS' ? { weighting: state.settings.chaosWeighting } : null} />
            </div>
          </Card>
          {state.mode === 'BATTLE_ROYALE' && (
            <Card title="Leaderboard" style={{ marginTop: 'var(--cc-space-5)' }}>
              <Leaderboard entries={state.leaderboard} />
            </Card>
          )}
          <Card title="How viewers play" style={{ marginTop: 'var(--cc-space-5)' }}>
            <HowToPlay mode={state.mode} />
          </Card>
        </Col>
      </Row>
    </div>
  )
}
