import { CreateSessionRequestSchema, SessionSettingsSchema, type Broadcast, type CreateSessionRequest } from '@crowdchess/contracts'

/** What the "pick a mode" form edits. Plain values a form can hold; `buildCreateRequest` turns them into the API's shape. */
export interface ModeConfigValues {
  mode: 'DEMOCRACY' | 'BATTLE_ROYALE' | 'CHAOS'
  roundDurationSeconds: number
  gracePeriodSeconds: number
  tieBreak: 'RANDOM' | 'DETERMINISTIC'
  /** Chaos only. */
  chaosWeighting: 'UNIFORM' | 'WEIGHTED'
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
  chaosWeighting: defaults.chaosWeighting,
  endIfNoProposals: defaults.noProposalBehavior === 'ABORT',
  maxCandidatesPerRound: defaults.maxCandidatesPerRound,
  streamerLichessUsername: '',
}

/** Chaos is meant to be quick (10 to 15 seconds); the other modes give viewers longer. */
export const defaultRoundSeconds = (mode: ModeConfigValues['mode']): number => (mode === 'CHAOS' ? 12 : 20)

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
export function buildCreateRequest(values: ModeConfigValues, broadcast: Pick<Broadcast, 'id' | 'title'> | null): CreateSessionRequest {
  return CreateSessionRequestSchema.parse({
    mode: values.mode,
    ...(broadcast ? { youtubeBroadcastId: broadcast.id, ...(broadcast.title.trim() ? { youtubeBroadcastTitle: broadcast.title.trim().slice(0, 150) } : {}) } : {}),
    settings: {
      roundDurationSeconds: values.roundDurationSeconds,
      gracePeriodSeconds: values.gracePeriodSeconds,
      tieBreak: values.tieBreak,
      chaosWeighting: values.chaosWeighting,
      noProposalBehavior: values.endIfNoProposals ? 'ABORT' : 'SKIP',
      maxCandidatesPerRound: values.maxCandidatesPerRound,
      streamerLichessUsername: values.streamerLichessUsername.trim(),
    },
  })
}

export const MODES = [
  { value: 'DEMOCRACY', label: 'Democracy', description: 'Viewers propose moves; the move most viewers propose is played.', available: true },
  { value: 'BATTLE_ROYALE', label: 'Battle Royale', description: 'The same choice as Democracy, but viewers who propose the played move earn 10 points on a leaderboard.', available: true },
  { value: 'CHAOS', label: 'Chaos', description: 'One of the proposed moves is picked at random, in a quick round.', available: true },
] as const
