import { describe, expect, it } from 'vitest'
import { formatAgo, formatClockTime, formatDuration, formatWhen, isActive, modeName, sessionTitle, splitSessions, type SessionListItem } from './summary'

const session = (id: string, status: string, mode = 'DEMOCRACY'): SessionListItem => ({
  id,
  streamerUserId: '550e8400-e29b-41d4-a716-446655440099',
  youtubeBroadcastId: null,
  youtubeBroadcastTitle: null,
  mode: mode as SessionListItem['mode'],
  status,
  settings: {} as SessionListItem['settings'],
  createdAt: '2026-11-27T19:02:00.000Z',
  startedAt: null,
  endedAt: null,
})

describe('session summaries', () => {
  it('names a session by its stream, or by its mode when it had none', () => {
    expect(modeName('BATTLE_ROYALE')).toBe('Battle Royale')
    expect(sessionTitle({ mode: 'CHAOS', youtubeBroadcastTitle: null })).toBe('Chaos session')
    expect(sessionTitle({ mode: 'CHAOS', youtubeBroadcastTitle: '   ' })).toBe('Chaos session')
    expect(sessionTitle({ mode: 'CHAOS', youtubeBroadcastTitle: 'Chess with chat \u2014 Sunday night' })).toBe('Chess with chat \u2014 Sunday night')
  })

  it('shows a running clock', () => {
    expect(formatClockTime(0)).toBe('00:00')
    expect(formatClockTime(42 * 60_000 + 18_000)).toBe('42:18')
    expect(formatClockTime(3_600_000 + 5 * 60_000 + 9_000)).toBe('1:05:09')
    expect(formatClockTime(-5_000)).toBe('00:00') // a clock slightly behind the server is not negative
  })

  it('treats anything that has not ended as active', () => {
    for (const s of ['DRAFT', 'WAITING_FOR_LICHESS_CHALLENGE', 'STREAMER_TURN', 'AUDIENCE_TURN', 'PAUSED']) expect(isActive(s)).toBe(true)
    for (const s of ['COMPLETED', 'ABORTED', 'FAILED']) expect(isActive(s)).toBe(false)
  })

  it('shows the newest active session as live and lists the rest', () => {
    const list = [session('a', 'COMPLETED'), session('b', 'AUDIENCE_TURN'), session('c', 'ABORTED'), session('d', 'PAUSED')]
    const { live, others } = splitSessions(list)
    expect(live?.id).toBe('b') // the list is newest first, so the first active one
    expect(others.map((s) => s.id)).toEqual(['a', 'c', 'd'])
  })

  it('has no live session when everything has ended', () => {
    expect(splitSessions([session('a', 'COMPLETED')]).live).toBeNull()
    expect(splitSessions([])).toEqual({ live: null, others: [] })
  })

  it.each([
    ['2026-11-27T19:00:00.000Z', '2026-11-27T19:00:20.000Z', 'under a minute'],
    ['2026-11-27T19:00:00.000Z', '2026-11-27T19:42:00.000Z', '42 min'],
    ['2026-11-27T19:00:00.000Z', '2026-11-27T20:05:00.000Z', '1 h 05 min'],
    ['2026-11-27T19:00:00.000Z', null, null],
  ])('says how long a session lasted (%s → %s)', (start, end, expected) => expect(formatDuration(start, end)).toBe(expected))

  it('says how long ago something happened', () => {
    const now = new Date('2026-11-27T12:00:00.000Z').getTime()
    expect(formatAgo('2026-11-27T11:59:50.000Z', now)).toBe('just now')
    expect(formatAgo('2026-11-27T11:18:00.000Z', now)).toBe('42 min ago')
    expect(formatAgo('2026-11-27T09:00:00.000Z', now)).toBe('3 h ago')
    expect(formatAgo('2026-11-26T11:00:00.000Z', now)).toBe('1 day ago')
    expect(formatAgo('2026-11-20T12:00:00.000Z', now)).toBe('7 days ago')
    expect(formatAgo('2026-11-27T13:00:00.000Z', now)).toBe('just now') // a clock a little ahead is not "in the future"
  })

  it('formats a date and 24-hour time', () => {
    expect(formatWhen('2026-11-27T19:02:00.000Z', 'en')).toMatch(/^Nov 2[78], \d{2}:\d{2}$/) // the day depends on the time zone
  })
})
