import { z } from 'zod'
import { GameModeSchema } from '../models/enums.js'
import { CandidateSummarySchema, LeaderboardEntrySchema } from '../events/index.js'
import { SessionSettingsSchema } from '../models/index.js'

// ─── Signed-in streamer (GET /api/auth/me, and every sign-in route) ───

/** A Lichess username as Lichess allows it: 2–30 letters, digits, `_` or `-`, starting with a letter or digit. */
export const LichessUsernameSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/, 'is not a valid Lichess username')

export const AuthUserSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  /** The Lichess account the streamer proved is theirs; null until verified. */
  lichessUsername: z.string().nullable(),
})
export type AuthUser = z.infer<typeof AuthUserSchema>

export const MeResponseSchema = z.object({ user: AuthUserSchema })
export type MeResponse = z.infer<typeof MeResponseSchema>

// ─── POST /api/auth/google → GET /api/auth/google/callback ───

export const GoogleSignInResponseSchema = z.object({ redirectUrl: z.string().url() })
export type GoogleSignInResponse = z.infer<typeof GoogleSignInResponseSchema>

export const GoogleSignInCallbackQuerySchema = z.object({ code: z.string().min(1).max(2048), state: z.string().min(1).max(256) })
export type GoogleSignInCallbackQuery = z.infer<typeof GoogleSignInCallbackQuerySchema>

/** The callback answers with the signed-in user (and the session cookie). */
export const GoogleSignInCallbackResponseSchema = MeResponseSchema

// ─── POST /api/lichess/verify → GET /api/lichess/verify/callback ───

export const LichessVerifyResponseSchema = z.object({ redirectUrl: z.string().url() })
export type LichessVerifyResponse = z.infer<typeof LichessVerifyResponseSchema>

export const LichessVerifyCallbackQuerySchema = GoogleSignInCallbackQuerySchema
export type LichessVerifyCallbackQuery = z.infer<typeof LichessVerifyCallbackQuerySchema>

/** The callback answers with the user, now with the verified `lichessUsername`. */
export const LichessVerifyCallbackResponseSchema = MeResponseSchema

// ─── Broadcast (YouTube) ───

export const BroadcastSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  status: z.enum(['active', 'upcoming', 'completed']),
  liveChatId: z.string().nullable(),
  scheduledStartTime: z.string().nullable(),
})
export type Broadcast = z.infer<typeof BroadcastSchema>

// ─── GET /api/youtube/status ───

export const YouTubeStatusResponseSchema = z.object({
  connected: z.boolean(),
  channelId: z.string().nullable(),
  /** The channel's display name; null if YouTube could not be asked right now. */
  channelTitle: z.string().nullable(),
})
export type YouTubeStatusResponse = z.infer<typeof YouTubeStatusResponseSchema>

// ─── POST /api/youtube/connect ───

export const ConnectYouTubeRequestSchema = z.object({})
export type ConnectYouTubeRequest = z.infer<typeof ConnectYouTubeRequestSchema>

export const ConnectYouTubeResponseSchema = z.object({
  redirectUrl: z.string().url(),
  state: z.string(),
})
export type ConnectYouTubeResponse = z.infer<typeof ConnectYouTubeResponseSchema>

// ─── GET /api/youtube/callback ───

export const YouTubeCallbackQuerySchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
})
export type YouTubeCallbackQuery = z.infer<typeof YouTubeCallbackQuerySchema>

export const YouTubeCallbackResponseSchema = z.object({
  success: z.boolean(),
  channelId: z.string().optional(),
})
export type YouTubeCallbackResponse = z.infer<typeof YouTubeCallbackResponseSchema>

// ─── GET /api/youtube/broadcasts ───

export const ListBroadcastsResponseSchema = z.object({
  broadcasts: z.array(BroadcastSchema),
})
export type ListBroadcastsResponse = z.infer<typeof ListBroadcastsResponseSchema>

// ─── POST /api/sessions ───

export const CreateSessionRequestSchema = z.object({
  mode: GameModeSchema,
  youtubeBroadcastId: z.string().optional(),
  /** The stream's title as the streamer saw it; stored for display. */
  youtubeBroadcastTitle: z.string().trim().max(150).optional(),
  settings: SessionSettingsSchema.partial().optional(),
})
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>

export const CreateSessionResponseSchema = z.object({
  session: z.object({
    id: z.string().uuid(),
    status: z.string(),
    mode: GameModeSchema,
    settings: SessionSettingsSchema,
    createdAt: z.string().datetime(),
  }),
})
export type CreateSessionResponse = z.infer<typeof CreateSessionResponseSchema>

// ─── POST /api/sessions/:id/start ───

export const StartSessionResponseSchema = z.object({
  session: z.object({
    id: z.string().uuid(),
    status: z.string(),
    mode: GameModeSchema,
  }),
})
export type StartSessionResponse = z.infer<typeof StartSessionResponseSchema>

// ─── POST /api/sessions/:id/pause ───

export const PauseSessionResponseSchema = z.object({
  session: z.object({
    id: z.string().uuid(),
    status: z.string(),
  }),
})
export type PauseSessionResponse = z.infer<typeof PauseSessionResponseSchema>

// ─── POST /api/sessions/:id/stop ───

export const StopSessionResponseSchema = z.object({
  session: z.object({
    id: z.string().uuid(),
    status: z.string(),
  }),
})
export type StopSessionResponse = z.infer<typeof StopSessionResponseSchema>

// ─── GET /api/sessions/:id ───

// ─── GET /api/sessions ───

/** The signed-in streamer's sessions, newest first. */
export const ListSessionsResponseSchema = z.object({
  sessions: z.array(
    z.object({
      id: z.string().uuid(),
      streamerUserId: z.string().uuid(),
      youtubeBroadcastId: z.string().nullable(),
      youtubeBroadcastTitle: z.string().nullable(),
      mode: GameModeSchema,
      status: z.string(),
      settings: SessionSettingsSchema,
      createdAt: z.string().datetime(),
      startedAt: z.string().datetime().nullable(),
      endedAt: z.string().datetime().nullable(),
    }),
  ),
})
export type ListSessionsResponse = z.infer<typeof ListSessionsResponseSchema>

export const GetSessionResponseSchema = z.object({
  session: z.object({
    id: z.string().uuid(),
    streamerUserId: z.string().uuid(),
    youtubeBroadcastId: z.string().nullable(),
    youtubeBroadcastTitle: z.string().nullable(),
    mode: GameModeSchema,
    status: z.string(),
    settings: SessionSettingsSchema,
    createdAt: z.string().datetime(),
    startedAt: z.string().datetime().nullable(),
    endedAt: z.string().datetime().nullable(),
  }),
  game: z
    .object({
      id: z.string().uuid(),
      platformGameId: z.string().nullable(),
      botColor: z.string(),
      currentFen: z.string(),
      status: z.string(),
      /** Moves played so far in standard notation, White's first. Empty if none or not known. */
      moveList: z.array(z.string()).default([]),
    })
    .nullable()
    .optional(),
  round: z
    .object({
      id: z.string().uuid(),
      ply: z.number(),
      mode: GameModeSchema,
      status: z.string(),
      opensAt: z.string().datetime(),
      closesAt: z.string().datetime().nullable(),
      selectedMove: z.string().nullable(),
      /** Whether the round was given its one grace period. */
      extended: z.boolean().default(false),
      /** One entry per distinct move, in the order first proposed (the same as `round.updated`). */
      candidates: z.array(CandidateSummarySchema).default([]),
      totalSubmissions: z.number().int().nonnegative().default(0),
    })
    .nullable()
    .optional(),
  /** Battle Royale standings, best first. Empty in other modes or before anyone has scored. */
  leaderboard: z.array(LeaderboardEntrySchema).default([]),
})
export type GetSessionResponse = z.infer<typeof GetSessionResponseSchema>

// ─── GET /api/lichess/bot ───

/** The Lichess account the bot plays as, so the streamer knows who to challenge. Null when no bot is configured. */
export const BotAccountResponseSchema = z.object({ username: z.string().nullable() })
export type BotAccountResponse = z.infer<typeof BotAccountResponseSchema>
