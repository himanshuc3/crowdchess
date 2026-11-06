import type { CandidateSummary, GetSessionResponse, LeaderboardEntry, RoundStatus, WSEvent } from '@crowdchess/contracts'

/** Everything the dashboard shows, built from what the page loaded and the events since. */
export interface DashboardState {
  sessionId: string
  mode: string
  status: string
  game: null | { fen: string; botColor: 'white' | 'black'; turn: 'white' | 'black' | null; moveList: string[]; isGameOver: boolean; isCheck: boolean }
  round: null | RoundView
  /** The last bot move Lichess confirmed. */
  lastConfirmed: null | { san: string; uci: string }
  leaderboard: LeaderboardEntry[]
  /** Newest first. */
  events: WSEvent[]
}

export interface RoundView {
  id: string
  ply: number
  status: RoundStatus
  /** When proposals stop being accepted (moves if the round is extended). */
  closesAt: string | null
  extended: boolean
  /** One entry per distinct move, numbered by position (first proposed first). */
  candidates: CandidateSummary[]
  totalSubmissions: number
  selectedMove: string | null
  selectedSan: string | null
}

export const MAX_LOG = 25

export type DashboardAction = { type: 'event'; event: WSEvent } | { type: 'loaded'; data: GetSessionResponse }

/** The starting point: the REST answer. Live detail (candidates, moves played) is not in it and fills in from events. */
export function initialState(data: GetSessionResponse): DashboardState {
  const { session, game, round } = data
  return {
    sessionId: session.id,
    mode: session.mode,
    status: session.status,
    game: game
      ? {
          fen: game.currentFen,
          botColor: game.botColor === 'white' ? 'white' : 'black',
          turn: game.currentFen.split(' ')[1] === 'b' ? 'black' : 'white',
          moveList: [],
          isGameOver: game.status !== 'ACTIVE',
          isCheck: false,
        }
      : null,
    round: round
      ? {
          id: round.id,
          ply: round.ply,
          status: round.status as RoundStatus,
          closesAt: round.closesAt,
          extended: false,
          candidates: [],
          totalSubmissions: 0,
          selectedMove: round.selectedMove,
          selectedSan: null,
        }
      : null,
    lastConfirmed: null,
    leaderboard: [],
    events: [],
  }
}

/** Applies one server event. Events for another session are ignored. */
export function dashboardReducer(state: DashboardState, action: DashboardAction): DashboardState {
  if (action.type === 'loaded') return initialState(action.data)

  const { event } = action
  if (event.sessionId !== state.sessionId) return state
  const logged = { ...state, events: [event, ...state.events].slice(0, MAX_LOG) }

  switch (event.type) {
    case 'session.updated':
      return { ...logged, status: event.status, mode: event.mode }

    case 'game.state':
      return {
        ...logged,
        game: {
          fen: event.fen,
          botColor: state.game?.botColor ?? 'black',
          turn: event.turn,
          moveList: event.moveList,
          isGameOver: event.isGameOver,
          isCheck: event.isCheck,
        },
      }

    case 'round.opened':
      return {
        ...logged,
        round: {
          id: event.roundId,
          ply: event.ply,
          status: 'OPEN',
          closesAt: event.closesAt,
          extended: false,
          candidates: [],
          totalSubmissions: 0,
          selectedMove: null,
          selectedSan: null,
        },
      }

    case 'round.extended':
      return state.round?.id === event.roundId ? { ...logged, round: { ...state.round, closesAt: event.closesAt, extended: true } } : logged

    case 'round.updated':
      return state.round?.id === event.roundId
        ? { ...logged, round: { ...state.round, candidates: event.candidates, totalSubmissions: event.totalSubmissions } }
        : logged

    case 'round.closed':
      return state.round?.id === event.roundId
        ? { ...logged, round: { ...state.round, status: event.status, selectedMove: event.selectedMove ?? state.round.selectedMove, selectedSan: event.selectedSan ?? state.round.selectedSan } }
        : logged

    case 'move.confirmed':
      return { ...logged, lastConfirmed: { san: event.moveSan, uci: event.moveUci } }

    case 'leaderboard.updated':
      return { ...logged, leaderboard: event.entries }
  }
}
