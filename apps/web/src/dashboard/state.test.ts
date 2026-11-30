import { describe, expect, it } from 'vitest'
import { AFTER_E4, AFTER_E4_E5, CANDIDATES, events, OTHER_SESSION_ID, ROUND_2_ID, ROUND_ID, sessionResponse, START_FEN } from './fixtures'
import { dashboardReducer, initialState, MAX_LOG, type DashboardState } from './state'

const closesAt = '2026-11-07T12:00:20.000Z'
const run = (state: DashboardState, ...evs: ReturnType<typeof events.sessionUpdated>[]) => evs.reduce((s, event) => dashboardReducer(s, { type: 'event', event }), state)

describe('initialState', () => {
  it('starts from what the page loaded', () => {
    const s = initialState(sessionResponse({ status: 'AUDIENCE_TURN', game: { id: 'g', platformGameId: 'x', botColor: 'white', currentFen: AFTER_E4, status: 'ACTIVE', moveList: ['e4'] }, round: { id: ROUND_ID, ply: 1, mode: 'DEMOCRACY', status: 'OPEN', opensAt: '2026-11-07T12:00:00.000Z', closesAt, selectedMove: null, extended: false, candidates: [], totalSubmissions: 0 } }))
    expect(s).toMatchObject({ status: 'AUDIENCE_TURN', mode: 'DEMOCRACY' })
    expect(s.game).toMatchObject({ fen: AFTER_E4, botColor: 'white', turn: 'black', moveList: ['e4'], isGameOver: false })
    expect(s.round).toMatchObject({ id: ROUND_ID, status: 'OPEN', closesAt, candidates: [], extended: false })
  })

  it('has no game or round before they exist', () => {
    expect(initialState(sessionResponse({ game: null }))).toMatchObject({ game: null, round: null })
  })

  it('treats a finished game as over', () => {
    expect(initialState(sessionResponse({ game: { id: 'g', platformGameId: 'x', botColor: 'black', currentFen: START_FEN, status: 'COMPLETED', moveList: [] } })).game?.isGameOver).toBe(true)
  })
})

describe('selection settings', () => {
  it('come from the session, so the dashboard can say how the move is chosen', () => {
    expect(initialState(sessionResponse()).settings).toMatchObject({ chaosWeighting: 'UNIFORM', tieBreak: 'RANDOM' })
    expect(initialState(sessionResponse({ mode: 'CHAOS', settings: { chaosWeighting: 'WEIGHTED' } })).settings.chaosWeighting).toBe('WEIGHTED')
    expect(typeof initialState(sessionResponse()).settings.roundDurationSeconds).toBe('number') // for the clock's bar
  })
})

describe('dashboardReducer', () => {
  const base = () => initialState(sessionResponse())

  it('follows the session status', () => {
    expect(run(base(), events.sessionUpdated('AUDIENCE_TURN')).status).toBe('AUDIENCE_TURN')
  })

  it('takes the position, turn and move list from game.state, keeping which colour the bot plays', () => {
    const s = run(base(), events.gameState(AFTER_E4, ['e4'], 'black', { isCheck: true }))
    expect(s.game).toMatchObject({ fen: AFTER_E4, turn: 'black', moveList: ['e4'], isCheck: true, botColor: 'black' })
  })

  it('creates the game view from game.state if the page loaded before there was a game', () => {
    const s = run(initialState(sessionResponse({ game: null })), events.gameState(START_FEN, [], 'white'))
    expect(s.game).toMatchObject({ fen: START_FEN, botColor: 'black' })
  })

  it('opens a round with its deadline and nothing proposed', () => {
    const s = run(base(), events.roundOpened(closesAt))
    expect(s.round).toMatchObject({ id: ROUND_ID, ply: 1, status: 'OPEN', closesAt, extended: false, candidates: [], totalSubmissions: 0, selectedMove: null })
  })

  it('shows proposals as they change', () => {
    const s = run(base(), events.roundOpened(closesAt), events.roundUpdated(CANDIDATES, 6))
    expect(s.round?.candidates.map((x) => [x.san, x.submissionCount])).toEqual([['e5', 2], ['Nf6', 3], ['c5', 1]])
    expect(s.round?.totalSubmissions).toBe(6)
    const next = run(s, events.roundUpdated([CANDIDATES[1]], 3))
    expect(next.round?.candidates).toHaveLength(1)
  })

  it('moves the deadline when a round is extended', () => {
    const later = '2026-11-07T12:00:25.000Z'
    const s = run(base(), events.roundOpened(closesAt), events.roundExtended(later))
    expect(s.round).toMatchObject({ closesAt: later, extended: true, status: 'OPEN' })
  })

  it('closes the round and records the chosen move', () => {
    const s = run(base(), events.roundOpened(closesAt), events.roundUpdated(), events.roundClosed('CLOSED'), events.roundClosed('SUBMITTING', 'g8f6', 'Nf6'))
    expect(s.round).toMatchObject({ status: 'SUBMITTING', selectedMove: 'g8f6', selectedSan: 'Nf6' })
    expect(s.round?.candidates).toHaveLength(3) // still there to show what was chosen from
  })

  it('does not lose the chosen move when a later close event carries none', () => {
    const s = run(base(), events.roundOpened(closesAt), events.roundClosed('SUBMITTING', 'g8f6', 'Nf6'), events.roundClosed('CONFIRMED'))
    expect(s.round).toMatchObject({ status: 'CONFIRMED', selectedMove: 'g8f6', selectedSan: 'Nf6' })
  })

  it('remembers the last move Lichess confirmed', () => {
    expect(run(base(), events.moveConfirmed('e7e5', 'e5', AFTER_E4_E5)).lastConfirmed).toEqual({ san: 'e5', uci: 'e7e5' })
  })

  it('starts with the leaderboard the server sent', () => {
    const board = [{ viewerId: 'UCa', viewerDisplayName: 'Alice', points: 20, rank: 1 }]
    expect(initialState(sessionResponse({ leaderboard: board })).leaderboard).toEqual(board)
  })

  it('replaces the whole leaderboard with each update, not merging', () => {
    const s = run(base(), events.leaderboard(), { ...events.leaderboard(), entries: [{ viewerId: 'UCz', viewerDisplayName: 'Zed', points: 40, rank: 1 }] } as never)
    expect(s.leaderboard.map((e) => e.viewerId)).toEqual(['UCz'])
  })

  it('starts with the leaderboard the server sent', () => {
    const board = [{ viewerId: 'UCa', viewerDisplayName: 'Alice', points: 20, rank: 1 }]
    expect(initialState(sessionResponse({ leaderboard: board })).leaderboard).toEqual(board)
  })

  it('replaces the whole leaderboard with each update, not merging', () => {
    const s = run(base(), events.leaderboard(), { ...events.leaderboard(), entries: [{ viewerId: 'UCz', viewerDisplayName: 'Zed', points: 40, rank: 1 }] } as never)
    expect(s.leaderboard.map((e) => e.viewerId)).toEqual(['UCz'])
  })

  it('takes the leaderboard', () => {
    expect(run(base(), events.leaderboard()).leaderboard).toEqual([{ viewerId: 'UCa', viewerDisplayName: 'Alice', points: 10, rank: 1 }])
  })

  it('ignores events for another session entirely', () => {
    const before = base()
    expect(run(before, events.sessionUpdated('PAUSED', OTHER_SESSION_ID))).toBe(before)
    expect(run(before, events.gameState(AFTER_E4, ['e4'], 'black', {}, OTHER_SESSION_ID))).toBe(before)
  })

  it('ignores updates for a round that is not the current one', () => {
    const s = run(base(), events.roundOpened(closesAt), events.roundUpdated(CANDIDATES, 6, ROUND_2_ID), events.roundClosed('CLOSED', null, null, ROUND_2_ID), events.roundExtended(closesAt, ROUND_2_ID))
    expect(s.round).toMatchObject({ id: ROUND_ID, status: 'OPEN', candidates: [], extended: false })
  })

  it('a new round replaces the old one, candidates and all', () => {
    const s = run(base(), events.roundOpened(closesAt), events.roundUpdated(), events.roundClosed('CONFIRMED', 'g8f6', 'Nf6'), events.roundOpened(closesAt, ROUND_2_ID, 3))
    expect(s.round).toMatchObject({ id: ROUND_2_ID, ply: 3, status: 'OPEN', candidates: [], selectedMove: null })
  })

  it('keeps a bounded log of recent events, newest first', () => {
    let s = base()
    for (let i = 0; i < MAX_LOG + 10; i++) s = run(s, events.sessionUpdated(i % 2 ? 'AUDIENCE_TURN' : 'STREAMER_TURN'))
    expect(s.events).toHaveLength(MAX_LOG)
    expect(s.events[0]).toMatchObject({ type: 'session.updated' })
  })

  it('a fresh REST answer replaces everything derived so far', () => {
    const live = run(base(), events.sessionUpdated('AUDIENCE_TURN'), events.roundOpened(closesAt), events.roundUpdated())
    const reloaded = dashboardReducer(live, { type: 'loaded', data: sessionResponse({ status: 'PAUSED' }) })
    expect(reloaded.status).toBe('PAUSED')
    expect(reloaded.round).toBeNull()
    expect(reloaded.events).toEqual([])
  })

  it('does not change the state it was given', () => {
    const before = base()
    const snapshot = JSON.stringify(before)
    run(before, events.sessionUpdated('PAUSED'), events.roundOpened(closesAt), events.gameState(AFTER_E4, ['e4'], 'black'))
    expect(JSON.stringify(before)).toBe(snapshot)
  })
})

describe('initialState from a full REST answer', () => {
  it('brings the move list, the candidates and the extension with it, so a refresh loses nothing', () => {
    const s = initialState(
      sessionResponse({
        status: 'AUDIENCE_TURN',
        game: { id: 'g', platformGameId: 'x', botColor: 'black', currentFen: AFTER_E4, status: 'ACTIVE', moveList: ['e4'] },
        round: { id: ROUND_ID, ply: 1, mode: 'DEMOCRACY', status: 'OPEN', opensAt: '2026-11-07T12:00:00.000Z', closesAt, selectedMove: null, extended: true, candidates: CANDIDATES, totalSubmissions: 6 },
      }),
    )
    expect(s.game?.moveList).toEqual(['e4'])
    expect(s.round).toMatchObject({ extended: true, totalSubmissions: 6, fenAtOpen: AFTER_E4 })
    expect(s.round?.candidates.map((c) => c.san)).toEqual(['e5', 'Nf6', 'c5'])
  })

  it('knows the san of an already chosen move', () => {
    const s = initialState(
      sessionResponse({
        game: { id: 'g', platformGameId: 'x', botColor: 'black', currentFen: AFTER_E4, status: 'ACTIVE', moveList: ['e4'] },
        round: { id: ROUND_ID, ply: 1, mode: 'DEMOCRACY', status: 'SUBMITTING', opensAt: '2026-11-07T12:00:00.000Z', closesAt, selectedMove: 'g8f6', extended: false, candidates: CANDIDATES, totalSubmissions: 6 },
      }),
    )
    expect(s.round).toMatchObject({ selectedMove: 'g8f6', selectedSan: 'Nf6' })
  })
})

describe('the streamer moves while viewers are still proposing', () => {
  const during = () => run(initialState(sessionResponse({ game: { id: 'g', platformGameId: 'x', botColor: 'black', currentFen: AFTER_E4, status: 'ACTIVE', moveList: ['e4'] } })), events.roundOpened(closesAt), events.roundUpdated())

  it('voids the open round and its candidates when the position changes, even if round.closed never arrives', () => {
    const s = run(during(), events.gameState(AFTER_E4_E5, ['e4', 'e5', 'Nf3'], 'black'))
    expect(s.round).toMatchObject({ status: 'SKIPPED', candidates: [], totalSubmissions: 0 })
  })

  it('does not void it for a repeat of the same position (clocks and en-passant do not matter)', () => {
    const s = run(during(), events.gameState(AFTER_E4.replace(' 0 1', ' 5 9'), ['e4'], 'black'))
    expect(s.round).toMatchObject({ status: 'OPEN', totalSubmissions: 6 })
  })

  it('leaves a round alone once it is no longer open (the bot’s own move changes the position)', () => {
    const closed = run(during(), events.roundClosed('SUBMITTING', 'g8f6', 'Nf6'))
    const s = run(closed, events.gameState(AFTER_E4_E5, ['e4', 'Nf6'], 'white'))
    expect(s.round).toMatchObject({ status: 'SUBMITTING', selectedMove: 'g8f6' })
    expect(s.round?.candidates).toHaveLength(3)
  })

  it('the server’s own round.closed (skipped) is applied too, and the next round starts clean', () => {
    const s = run(during(), events.roundClosed('SKIPPED'), events.gameState(AFTER_E4_E5, ['e4', 'e5', 'Nf3'], 'black'), events.roundOpened(closesAt, ROUND_2_ID, 3))
    expect(s.round).toMatchObject({ id: ROUND_2_ID, status: 'OPEN', candidates: [], fenAtOpen: AFTER_E4_E5 })
  })

  it('a late update for the voided round does not bring its candidates back', () => {
    const s = run(during(), events.roundClosed('SKIPPED'), events.roundOpened(closesAt, ROUND_2_ID, 3), events.roundUpdated(CANDIDATES, 6, ROUND_ID))
    expect(s.round).toMatchObject({ id: ROUND_2_ID, candidates: [] })
  })
})

describe('events out of order after a reconnect', () => {
  const fresh = () => initialState(sessionResponse())

  it('an update for a round we never saw open is ignored rather than invented', () => {
    expect(run(fresh(), events.roundUpdated()).round).toBeNull()
  })

  it('an extension or close for an unknown round changes nothing', () => {
    const s = run(fresh(), events.roundExtended(closesAt), events.roundClosed('CONFIRMED', 'g8f6', 'Nf6'))
    expect(s.round).toBeNull()
  })

  it('move.confirmed before game.state is kept, and the game catches up', () => {
    const s = run(fresh(), events.moveConfirmed('e7e5', 'e5', AFTER_E4_E5), events.gameState(AFTER_E4_E5, ['e4', 'e5'], 'white'))
    expect(s.lastConfirmed).toEqual({ san: 'e5', uci: 'e7e5' })
    expect(s.game?.moveList).toEqual(['e4', 'e5'])
  })
})
