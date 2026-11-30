import type { CandidateSummary, GetSessionResponse, LeaderboardEntry, RoundStatus, WSEvent } from '@crowdchess/contracts'

/** Everything the dashboard shows, built from what the page loaded and the events since. */
export interface DashboardState {
  sessionId: string
  /** The stream's title, if one was chosen. */
  title: string | null
  /** When the streamer first started the session. */
  startedAt: string | null
  mode: string
  /** The settings that decide how a move is chosen, so the dashboard can say so. */
  settings: { chaosWeighting: 'UNIFORM' | 'WEIGHTED'; tieBreak: 'RANDOM' | 'DETERMINISTIC'; roundDurationSeconds: number; streamerLichessUsername: string | null }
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
  /** The position the round was opened on. If the game moves to another while it is open, the round is void. */
  fenAtOpen: string | null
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
    title: session.youtubeBroadcastTitle,
    startedAt: session.startedAt,
    mode: session.mode,
    settings: { chaosWeighting: session.settings.chaosWeighting, tieBreak: session.settings.tieBreak, roundDurationSeconds: session.settings.roundDurationSeconds, streamerLichessUsername: session.settings.streamerLichessUsername ?? null },
    status: session.status,
    game: game
      ? {
          fen: game.currentFen,
          botColor: game.botColor === 'white' ? 'white' : 'black',
          turn: game.currentFen.split(' ')[1] === 'b' ? 'black' : 'white',
          moveList: game.moveList,
          isGameOver: game.status !== 'ACTIVE',
          isCheck: false,
        }
      : null,
    round: round
      ? {
          id: round.id,
          ply: round.ply,
          status: round.status as RoundStatus,
          fenAtOpen: game?.currentFen ?? null,
          closesAt: round.closesAt,
          extended: round.extended,
          candidates: round.candidates,
          totalSubmissions: round.totalSubmissions,
          selectedMove: round.selectedMove,
          selectedSan: round.candidates.find((c) => c.canonicalUci === round.selectedMove)?.san ?? null,
        }
      : null,
    lastConfirmed: null,
    leaderboard: data.leaderboard,
    events: [],
  }
}

/** Same position for our purposes: pieces, side to move and castling rights (clocks and en-passant don't matter). */
function samePosition(a: string, b: string): boolean {
  const key = (fen: string) => fen.split(' ').slice(0, 3).join(' ')
  return key(a) === key(b)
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

    case 'game.state': {
      // The streamer moved (or Lichess changed the game) while viewers were still proposing: the
      // proposals answer a position that no longer exists. The server says so with round.closed; if
      // that event is late or lost, don't leave stale candidates on screen.
      const round =
        state.round?.status === 'OPEN' && state.round.fenAtOpen && !samePosition(state.round.fenAtOpen, event.fen)
          ? { ...state.round, status: 'SKIPPED' as const, candidates: [], totalSubmissions: 0 }
          : state.round
      return {
        ...logged,
        round,
        game: {
          fen: event.fen,
          botColor: state.game?.botColor ?? 'black',
          turn: event.turn,
          moveList: event.moveList,
          isGameOver: event.isGameOver,
          isCheck: event.isCheck,
        },
      }
    }

    case 'round.opened':
      return {
        ...logged,
        round: {
          id: event.roundId,
          ply: event.ply,
          status: 'OPEN',
          fenAtOpen: state.game?.fen ?? null,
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
