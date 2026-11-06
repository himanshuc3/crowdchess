import { z } from 'zod'

// ─── Normalized events ───
// These are what the rest of CrowdChess sees. Raw Lichess JSON never leaves this package.

/** Lichess game statuses. `created` and `started` mean the game is still going. */
export type LichessGameStatus =
  | 'created'
  | 'started'
  | 'aborted'
  | 'mate'
  | 'resign'
  | 'stalemate'
  | 'timeout'
  | 'draw'
  | 'outoftime'
  | 'cheat'
  | 'noStart'
  | 'unknownFinish'
  | 'variantEnd'

export type Side = 'white' | 'black'

export interface PlayerRef {
  id: string
  name: string
}

export type IncomingEvent =
  | {
      type: 'challenge'
      challengeId: string
      challenger: PlayerRef
      rated: boolean
      variant: string
      speed: string
      color: 'white' | 'black' | 'random'
    }
  | { type: 'challengeCanceled'; challengeId: string }
  | { type: 'challengeDeclined'; challengeId: string }
  | { type: 'gameStart'; gameId: string }
  | { type: 'gameFinish'; gameId: string }

export type GameStreamEvent =
  | {
      type: 'gameFull'
      gameId: string
      white: PlayerRef | null
      black: PlayerRef | null
      /** null means the standard starting position. */
      initialFen: string | null
      /** UCI moves played so far. */
      moves: string[]
      status: LichessGameStatus
      winner?: Side
    }
  | { type: 'gameState'; moves: string[]; status: LichessGameStatus; winner?: Side }
  | { type: 'chatLine'; room: string; username: string; text: string }
  | { type: 'opponentGone'; gone: boolean; claimWinInSeconds?: number }

const ONGOING: ReadonlySet<string> = new Set(['created', 'started'])

/** True once Lichess says the game is over. */
export function isFinishedStatus(status: LichessGameStatus): boolean {
  return !ONGOING.has(status)
}

/** `moves` arrives as one space-separated string, empty at the start. */
export function splitMoves(moves: string): string[] {
  const trimmed = moves.trim()
  return trimmed === '' ? [] : trimmed.split(/\s+/)
}

// ─── Raw schemas (only the fields we use; Lichess adds fields freely) ───

const player = z
  .object({ id: z.string().optional(), name: z.string().optional(), username: z.string().optional() })
  .passthrough()

const rawChallenge = z
  .object({
    id: z.string(),
    challenger: player,
    rated: z.boolean().default(false),
    variant: z.object({ key: z.string() }).passthrough().default({ key: 'standard' }),
    speed: z.string().default('unknown'),
    color: z.enum(['white', 'black', 'random']).default('random'),
  })
  .passthrough()

const rawGameRef = z.object({ gameId: z.string().optional(), id: z.string().optional() }).passthrough()

const incomingSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('challenge'), challenge: rawChallenge }).passthrough(),
  z.object({ type: z.literal('challengeCanceled'), challenge: z.object({ id: z.string() }).passthrough() }).passthrough(),
  z.object({ type: z.literal('challengeDeclined'), challenge: z.object({ id: z.string() }).passthrough() }).passthrough(),
  z.object({ type: z.literal('gameStart'), game: rawGameRef }).passthrough(),
  z.object({ type: z.literal('gameFinish'), game: rawGameRef }).passthrough(),
])

const status = z.string() as unknown as z.ZodType<LichessGameStatus>
const winner = z.enum(['white', 'black']).optional()
const rawState = z
  .object({ moves: z.string().default(''), status: status.default('started'), winner })
  .passthrough()

const gameSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('gameFull'),
      id: z.string(),
      white: player.nullish(),
      black: player.nullish(),
      initialFen: z.string().default('startpos'),
      state: rawState,
    })
    .passthrough(),
  rawState.extend({ type: z.literal('gameState') }),
  z.object({ type: z.literal('chatLine'), room: z.string().default('player'), username: z.string(), text: z.string() }).passthrough(),
  z
    .object({ type: z.literal('opponentGone'), gone: z.boolean(), claimWinInSeconds: z.number().optional() })
    .passthrough(),
])

const toPlayer = (p: z.infer<typeof player> | null | undefined): PlayerRef | null => {
  if (!p) return null // e.g. an AI opponent has no id
  const name = p.name ?? p.username ?? p.id
  if (!p.id && !name) return null
  return { id: p.id ?? name!.toLowerCase(), name: name ?? p.id! }
}

/**
 * Converts a raw object from `/api/stream/event` to an IncomingEvent.
 * Returns null for event types we do not use. Throws ZodError if a known type is malformed.
 */
export function normalizeIncomingEvent(raw: unknown): IncomingEvent | null {
  if (!isTyped(raw) || !incomingTypes.has(raw.type)) return null
  const e = incomingSchema.parse(raw)
  switch (e.type) {
    case 'challenge': {
      const c = e.challenge
      return {
        type: 'challenge',
        challengeId: c.id,
        challenger: toPlayer(c.challenger) ?? { id: 'unknown', name: 'unknown' },
        rated: c.rated,
        variant: c.variant.key,
        speed: c.speed,
        color: c.color,
      }
    }
    case 'challengeCanceled':
    case 'challengeDeclined':
      return { type: e.type, challengeId: e.challenge.id }
    case 'gameStart':
    case 'gameFinish': {
      const gameId = e.game.gameId ?? e.game.id
      if (!gameId) throw new Error(`${e.type} event without a game id`)
      return { type: e.type, gameId }
    }
  }
}

/**
 * Converts a raw object from `/api/bot/game/stream/{id}` to a GameStreamEvent.
 * Returns null for event types we do not use. Throws ZodError if a known type is malformed.
 */
export function normalizeGameEvent(raw: unknown): GameStreamEvent | null {
  if (!isTyped(raw) || !gameTypes.has(raw.type)) return null
  const e = gameSchema.parse(raw)
  switch (e.type) {
    case 'gameFull':
      return {
        type: 'gameFull',
        gameId: e.id,
        white: toPlayer(e.white),
        black: toPlayer(e.black),
        initialFen: e.initialFen === 'startpos' ? null : e.initialFen,
        moves: splitMoves(e.state.moves),
        status: e.state.status,
        ...(e.state.winner ? { winner: e.state.winner } : {}),
      }
    case 'gameState':
      return {
        type: 'gameState',
        moves: splitMoves(e.moves),
        status: e.status,
        ...(e.winner ? { winner: e.winner } : {}),
      }
    case 'chatLine':
      return { type: 'chatLine', room: e.room, username: e.username, text: e.text }
    case 'opponentGone':
      return {
        type: 'opponentGone',
        gone: e.gone,
        ...(e.claimWinInSeconds !== undefined ? { claimWinInSeconds: e.claimWinInSeconds } : {}),
      }
  }
}

const incomingTypes = new Set(['challenge', 'challengeCanceled', 'challengeDeclined', 'gameStart', 'gameFinish'])
const gameTypes = new Set(['gameFull', 'gameState', 'chatLine', 'opponentGone'])

function isTyped(raw: unknown): raw is { type: string } {
  return typeof raw === 'object' && raw !== null && typeof (raw as { type?: unknown }).type === 'string'
}
