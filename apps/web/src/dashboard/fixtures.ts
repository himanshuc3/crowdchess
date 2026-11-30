import type { GetSessionResponse, WSEvent } from '@crowdchess/contracts'

export const SESSION_ID = '550e8400-e29b-41d4-a716-446655440000'
export const OTHER_SESSION_ID = '550e8400-e29b-41d4-a716-4466554400ff'
export const GAME_ID = '550e8400-e29b-41d4-a716-446655440010'
export const ROUND_ID = '550e8400-e29b-41d4-a716-446655440020'
export const ROUND_2_ID = '550e8400-e29b-41d4-a716-446655440021'
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
export const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
export const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'

export const SETTINGS = { roundDurationSeconds: 20, gracePeriodSeconds: 5, tieBreak: 'RANDOM', chaosWeighting: 'UNIFORM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50 } as const

export function sessionResponse(over: { status?: string; mode?: string; settings?: { chaosWeighting?: 'UNIFORM' | 'WEIGHTED'; tieBreak?: 'RANDOM' | 'DETERMINISTIC' }; game?: GetSessionResponse['game']; round?: GetSessionResponse['round']; leaderboard?: GetSessionResponse['leaderboard'] } = {}): GetSessionResponse {
  return {
    session: {
      id: SESSION_ID,
      streamerUserId: '550e8400-e29b-41d4-a716-446655440099',
      youtubeBroadcastId: 'live1',
      youtubeBroadcastTitle: null,
      mode: (over.mode ?? 'DEMOCRACY') as 'DEMOCRACY',
      status: over.status ?? 'STREAMER_TURN',
      settings: { ...SETTINGS, ...over.settings },
      createdAt: '2026-11-07T10:00:00.000Z',
      startedAt: null,
      endedAt: null,
    },
    game: over.game === undefined ? { id: GAME_ID, platformGameId: 'abc12345', botColor: 'black', currentFen: START_FEN, status: 'ACTIVE', moveList: [] } : over.game,
    round: over.round === undefined ? null : over.round,
    leaderboard: over.leaderboard ?? [],
  }
}

const c = (n: number, san: string, uci: string, submissionCount: number) => ({
  candidateId: `550e8400-e29b-41d4-a716-4466554400${String(n).padStart(2, '0')}`,
  canonicalUci: uci,
  san,
  submissionCount,
})
export const CANDIDATES = [c(30, 'e5', 'e7e5', 2), c(31, 'Nf6', 'g8f6', 3), c(32, 'c5', 'c7c5', 1)]

export const events = {
  sessionUpdated: (status: string, sessionId = SESSION_ID): WSEvent => ({ type: 'session.updated', sessionId, status: status as never, mode: 'DEMOCRACY' }),
  gameState: (fen: string, moveList: string[], turn: 'white' | 'black', extra: Partial<{ isGameOver: boolean; isCheck: boolean }> = {}, sessionId = SESSION_ID): WSEvent => ({
    type: 'game.state', sessionId, gameId: GAME_ID, fen, turn, moveList, isCheck: extra.isCheck ?? false, isCheckmate: false, isStalemate: false, isGameOver: extra.isGameOver ?? false,
  }),
  roundOpened: (closesAt: string, roundId = ROUND_ID, ply = 1, sessionId = SESSION_ID): WSEvent => ({ type: 'round.opened', sessionId, roundId, ply, mode: 'DEMOCRACY', closesAt }),
  roundUpdated: (candidates = CANDIDATES, total = 6, roundId = ROUND_ID, sessionId = SESSION_ID): WSEvent => ({ type: 'round.updated', sessionId, roundId, candidates, totalSubmissions: total }),
  roundExtended: (closesAt: string, roundId = ROUND_ID): WSEvent => ({ type: 'round.extended', sessionId: SESSION_ID, roundId, closesAt }),
  roundClosed: (status: string, selectedMove: string | null = null, selectedSan: string | null = null, roundId = ROUND_ID): WSEvent => ({
    type: 'round.closed', sessionId: SESSION_ID, roundId, status: status as never, selectedMove, selectedSan,
  }),
  moveConfirmed: (uci: string, san: string, fen: string): WSEvent => ({ type: 'move.confirmed', sessionId: SESSION_ID, gameId: GAME_ID, roundId: ROUND_ID, moveUci: uci, moveSan: san, fen }),
  leaderboard: (): WSEvent => ({ type: 'leaderboard.updated', sessionId: SESSION_ID, entries: [{ viewerId: 'UCa', viewerDisplayName: 'Alice', points: 10, rank: 1 }] }),
}
