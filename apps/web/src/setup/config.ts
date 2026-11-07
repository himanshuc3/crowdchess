import { CreateSessionRequestSchema, SessionSettingsSchema, type Broadcast, type CreateSessionRequest } from '@crowdchess/contracts'

/** What the "pick a mode" form edits. Plain values a form can hold; `buildCreateRequest` turns them into the API's shape. */
export interface ModeConfigValues {
  mode: 'DEMOCRACY' | 'BATTLE_ROYALE'
  roundDurationSeconds: number
  gracePeriodSeconds: number
  tieBreak: 'RANDOM' | 'DETERMINISTIC'
  /** True: end the session if nobody proposes a move. False: CrowdChess plays its own move. */
  endIfNoProposals: boolean
  maxCandidatesPerRound: number
  streamerLichessUsername: string
}

const defaults = SessionSettingsSchema.parse({})

export const defaultConfig: ModeConfigValues = {
  mode: 'DEMOCRACY',
  roundDurationSeconds: defaults.roundDurationSeconds,
  gracePeriodSeconds: defaults.gracePeriodSeconds,
  tieBreak: defaults.tieBreak,
  endIfNoProposals: defaults.noProposalBehavior === 'ABORT',
  maxCandidatesPerRound: defaults.maxCandidatesPerRound,
  streamerLichessUsername: '',
}

/** Limits the form enforces (the server accepts wider ones; these are what makes sense on a stream). */
export const limits = {
  roundDurationSeconds: { min: 5, max: 120 },
  gracePeriodSeconds: { min: 1, max: 30 },
  maxCandidatesPerRound: { min: 2, max: 100 },
} as const

/** Lichess usernames: 2 to 20 letters, digits, underscores or hyphens, starting with a letter or digit. */
export const LICHESS_USERNAME = /^[A-Za-z0-9][A-Za-z0-9_-]{1,19}$/

/**
 * The request that creates the session. Checked against the same schema the server uses, so a value
 * the form lets through but the server would refuse is caught here, with a message, before sending.
 */
export function buildCreateRequest(values: ModeConfigValues, broadcast: Pick<Broadcast, 'id'> | null): CreateSessionRequest {
  return CreateSessionRequestSchema.parse({
    mode: values.mode,
    ...(broadcast ? { youtubeBroadcastId: broadcast.id } : {}),
    settings: {
      roundDurationSeconds: values.roundDurationSeconds,
      gracePeriodSeconds: values.gracePeriodSeconds,
      tieBreak: values.tieBreak,
      noProposalBehavior: values.endIfNoProposals ? 'ABORT' : 'SKIP',
      maxCandidatesPerRound: values.maxCandidatesPerRound,
      streamerLichessUsername: values.streamerLichessUsername.trim(),
    },
  })
}

export const MODES = [
  { value: 'DEMOCRACY', label: 'Democracy', description: 'Viewers propose moves; the move most viewers propose is played.', available: true },
  { value: 'BATTLE_ROYALE', label: 'Battle Royale', description: 'The same choice as Democracy, but viewers who propose the played move earn 10 points on a leaderboard.', available: true },
  { value: 'CHAOS', label: 'Chaos', description: 'A random proposed move is played.', available: false },
] as const
