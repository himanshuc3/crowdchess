import { Statistic } from 'antd'
import { Pill } from '../components/Pill'
import type { RoundView } from './state'

const { Countdown } = Statistic

/** How long viewers have left to propose a move. */
export function RoundTimer({ round }: { round: RoundView | null }) {
  if (!round || round.status !== 'OPEN' || !round.closesAt) {
    const text = !round ? 'No round yet' : round.status === 'OPEN' ? 'Round open' : 'Round closed'
    return <Statistic title="Time left to propose" value={text} valueStyle={{ fontSize: 18 }} />
  }
  return (
    <div data-testid="round-countdown">
      {/* Keyed by deadline so an extension restarts the countdown from the new time. */}
      <Countdown key={round.closesAt} title="Time left to propose" value={new Date(round.closesAt).getTime()} format="mm:ss" />
      {round.extended && <Pill tone="attention">Extra time: nobody has proposed a move</Pill>}
    </div>
  )
}
