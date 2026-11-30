import { useEffect, useState } from 'react'
import { ToneBadge } from '@/components/ToneBadge'
import { Progress } from '@/components/ui/progress'
import type { RoundView } from './state'

/** Milliseconds until `closesAt`, ticking, never below zero; null when there is no deadline. */
export function useCountdown(closesAt: string | null): number | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!closesAt) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [closesAt])
  return closesAt ? Math.max(0, new Date(closesAt).getTime() - now) : null
}

/** The current time, ticking every `intervalMs`; `null` stops the clock. */
export function useNow(intervalMs: number | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (intervalMs === null) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

/** 14 seconds is `0:14`, 75 is `1:15`. */
export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** How long viewers have left to choose a move, as a clock and a bar that empties. */
export function RoundTimer({ round, totalSeconds }: { round: RoundView | null; totalSeconds?: number }) {
  const open = Boolean(round && round.status === 'OPEN' && round.closesAt)
  const left = useCountdown(open ? round!.closesAt : null)

  if (!open || left === null) {
    const text = !round ? 'No round yet' : round.status === 'OPEN' ? 'Round open' : 'Round closed'
    return <p className="font-display text-xl font-bold">{text}</p>
  }

  const share = totalSeconds ? Math.min(100, (left / (totalSeconds * 1000)) * 100) : 100
  return (
    <div data-testid="round-countdown" className="grid gap-3">
      <span className="sr-only">Time left to propose</span>
      <div className="flex items-center justify-between gap-3">
        <span className="font-display text-5xl font-bold leading-none tracking-tight text-chart-1 tabular-nums">{formatClock(left)}</span>
        {round!.extended && <ToneBadge tone="attention">Extra time: nobody has proposed a move</ToneBadge>}
      </div>
      <Progress value={share} aria-label="Time left" trackClassName="h-2 rounded-full border-0 bg-track" indicatorClassName="rounded-full border-0 bg-chart-1" />
    </div>
  )
}
