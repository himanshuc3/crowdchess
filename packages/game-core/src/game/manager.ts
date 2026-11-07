import type {
  BotColor,
  GameMode,
  RoundClosedEvent,
  RoundExtendedEvent,
  RoundOpenedEvent,
  RoundStatus,
} from '@crowdchess/contracts'
import { applyMove, getLegalMoves, parseMove, plyOf, whoseTurn } from '@crowdchess/chess'
import type { Game, Prisma, PrismaClient, Round } from '@crowdchess/database'
import type { GameModeStrategy, StrategyCandidate } from '@crowdchess/modes'
import { aggregateCandidates } from '../ingestion/candidates.js'
import { InMemoryRoundTimer, type RoundTimer } from './timer.js'

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
export const DEFAULT_ROUND_DURATION_MS = 30_000
/** How many times the audience is asked for one ply when Lichess keeps refusing the move. */
export const MAX_ROUND_ATTEMPTS = 3

/** Rounds in these statuses still need attention; at most one exists per game. */
export const ACTIVE_ROUND_STATUSES: readonly RoundStatus[] = ['OPEN', 'CLOSED', 'SUBMITTING']

/** Viewer ids starting with this belong to CrowdChess itself (fallback moves), not to the audience. */
export const BOT_VIEWER_PREFIX = 'bot:'

export type GameManagerEvent = RoundOpenedEvent | RoundClosedEvent | RoundExtendedEvent
export type GameManagerListener = (event: GameManagerEvent) => void

export class GameNotFoundError extends Error {
  constructor(public readonly gameId: string) {
    super(`Game ${gameId} not found`)
    this.name = 'GameNotFoundError'
  }
}

export class RoundNotFoundError extends Error {
  constructor(public readonly roundId: string) {
    super(`Round ${roundId} not found`)
    this.name = 'RoundNotFoundError'
  }
}

export class GameNotActiveError extends Error {
  constructor(public readonly gameId: string, public readonly status: string) {
    super(`Game ${gameId} is ${status}, not ACTIVE`)
    this.name = 'GameNotActiveError'
  }
}

export class NotBotTurnError extends Error {
  constructor(public readonly gameId: string, public readonly turn: string) {
    super(`Cannot open a round in game ${gameId}: it is ${turn}'s turn, not the bot's`)
    this.name = 'NotBotTurnError'
  }
}

/** The game already has an active round for a different ply, or a finished round for this ply. */
export class RoundConflictError extends Error {
  constructor(public readonly gameId: string, message: string) {
    super(message)
    this.name = 'RoundConflictError'
  }
}

export class InvalidRoundStateError extends Error {
  constructor(
    public readonly roundId: string,
    public readonly actual: string,
    public readonly expected: readonly string[],
  ) {
    super(`Round ${roundId} is ${actual}; expected ${expected.join(' or ')}`)
    this.name = 'InvalidRoundStateError'
  }
}

export interface CreateGameInput {
  sessionId: string
  platformGameId?: string
  botColor?: BotColor
  fen?: string
}

export interface OpenRoundOptions {
  /** Defaults to the session's mode. */
  mode?: GameMode
  durationMs?: number
  /**
   * Extra time given once, at the deadline, if the audience has put no move forward. 0 (the
   * default) closes the round at the deadline regardless.
   */
  graceMs?: number
}

export type SettleDeadlineResult =
  | { action: 'EXTENDED'; round: Round }
  | { action: 'CLOSED'; round: Round }
  /** The round was already past OPEN, or its deadline is still ahead. */
  | { action: 'NONE'; round: Round }

export interface OpenRoundResult {
  round: Round
  /** False when an identical open round already existed (the call was a no-op). */
  created: boolean
}

export type SelectMoveResult =
  | { outcome: 'SELECTED'; roundId: string; gameId: string; uci: string; san: string; fen: string }
  /** selectMove was already called for this round; this is the same selection again. */
  | { outcome: 'ALREADY_SELECTED'; roundId: string; gameId: string; uci: string; san: string; fen: string }
  | { outcome: 'NO_CANDIDATES'; roundId: string }
  | { outcome: 'STALE'; roundId: string }
  | { outcome: 'INVALID_SELECTION'; roundId: string }

export interface SyncPositionResult {
  /** The bot's submitted move showed up in the position. */
  confirmedRoundId: string | null
  /** Rounds discarded because the position changed under them. */
  skippedRoundIds: string[]
}

/**
 * Orchestrates one audience round per bot turn.
 *
 * Every status change is a guarded UPDATE (`WHERE id AND status = <what we read>`), so concurrent
 * callers (a timer firing while a streamer move arrives) cannot both win. Operations are
 * idempotent: repeating one that already happened returns the existing result instead of failing.
 */
export class GameManager {
  private readonly listeners = new Set<GameManagerListener>()

  constructor(
    private readonly prisma: PrismaClient,
    private readonly timer: RoundTimer = new InMemoryRoundTimer(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  onEvent(listener: GameManagerListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async createGame(input: CreateGameInput): Promise<Game> {
    return this.prisma.game.create({
      data: {
        sessionId: input.sessionId,
        platformGameId: input.platformGameId ?? null,
        botColor: input.botColor ?? 'black',
        currentFen: input.fen ?? START_FEN,
      },
    })
  }

  async getGame(gameId: string): Promise<Game> {
    const game = await this.prisma.game.findUnique({ where: { id: gameId } })
    if (!game) throw new GameNotFoundError(gameId)
    return game
  }

  async getRound(roundId: string): Promise<Round> {
    const round = await this.prisma.round.findUnique({ where: { id: roundId } })
    if (!round) throw new RoundNotFoundError(roundId)
    return round
  }

  /** The game's round that is OPEN, CLOSED or SUBMITTING, if any. */
  async getActiveRound(gameId: string): Promise<Round | null> {
    return this.prisma.round.findFirst({
      where: { gameId, status: { in: [...ACTIVE_ROUND_STATUSES] } },
    })
  }

  /**
   * Opens the audience round for the bot's current turn.
   *
   * Calling it again while that same round is still OPEN returns the existing round. It throws
   * if the game is over, if it is not the bot's turn, or if the game already has a different
   * active round or a finished round for this ply (one ply never gets two rounds).
   */
  async openRound(gameId: string, options: OpenRoundOptions = {}): Promise<OpenRoundResult> {
    const game = await this.prisma.game.findUnique({
      where: { id: gameId },
      include: { session: { select: { id: true, mode: true } } },
    })
    if (!game) throw new GameNotFoundError(gameId)
    if (game.status !== 'ACTIVE') throw new GameNotActiveError(gameId, game.status)

    const turn = whoseTurn(game.currentFen)
    if (turn !== game.botColor) throw new NotBotTurnError(gameId, turn)

    const ply = plyOf(game.currentFen)
    const found = await this.findOpenOrConflict(gameId, ply)
    if (found.round) return { round: found.round, created: false }
    const attempt = found.nextAttempt

    const mode = options.mode ?? (game.session.mode as GameMode)
    const opensAt = this.now()
    const closesAt = new Date(opensAt.getTime() + (options.durationMs ?? DEFAULT_ROUND_DURATION_MS))

    let round: Round
    try {
      round = await this.prisma.round.create({
        data: { gameId, ply, attempt, mode, status: 'OPEN', opensAt, closesAt },
      })
    } catch (err) {
      if (isUniqueViolation(err)) {
        // Lost a race with another opener; if it opened the same round, that is our answer.
        const winner = await this.findOpenOrConflict(gameId, ply)
        if (winner.round) return { round: winner.round, created: false }
      }
      throw err
    }

    await this.armTimer(round.id, closesAt, options.graceMs ?? 0)
    this.emit({
      type: 'round.opened',
      sessionId: game.session.id,
      roundId: round.id,
      ply,
      mode: mode,
      closesAt: closesAt.toISOString(),
    })
    return { round, created: true }
  }

  /**
   * Closes an OPEN round so no more candidates are accepted. Closing a round that is already
   * closed (or further along) is a no-op that returns the round as it is.
   */
  async closeRound(roundId: string): Promise<Round> {
    const result = await this.prisma.round.updateMany({
      where: { id: roundId, status: 'OPEN' },
      data: { status: 'CLOSED', closesAt: this.now() },
    })
    await this.timer.cancel(roundId)
    const round = await this.getRound(roundId)
    if (result.count === 1) await this.emitClosed(round)
    return round
  }

  /**
   * Picks the move for a CLOSED round using the strategy, after re-validating against the
   * game's current position. Moves the round to SUBMITTING on success, or to EXPIRED / SKIPPED
   * when there is nothing safe to play.
   */
  async selectMove(roundId: string, strategy: GameModeStrategy): Promise<SelectMoveResult> {
    const round = await this.prisma.round.findUnique({
      where: { id: roundId },
      include: {
        game: true,
        moveCandidates: { where: { valid: true }, orderBy: { createdAt: 'asc' } },
      },
    })
    if (!round) throw new RoundNotFoundError(roundId)
    const { game } = round

    if (round.status === 'SUBMITTING' && round.selectedMove) {
      return {
        outcome: 'ALREADY_SELECTED',
        roundId,
        gameId: game.id,
        uci: round.selectedMove,
        san: parseMove(round.selectedMove, readFenBefore(round) ?? game.currentFen).san,
        fen: readFenBefore(round) ?? game.currentFen,
      }
    }
    if (round.status !== 'CLOSED') throw new InvalidRoundStateError(roundId, round.status, ['CLOSED'])

    const stale =
      game.status !== 'ACTIVE' ||
      plyOf(game.currentFen) !== round.ply ||
      whoseTurn(game.currentFen) !== game.botColor
    if (stale) {
      await this.skipRound(roundId, 'POSITION_CHANGED')
      return { outcome: 'STALE', roundId }
    }

    const legal = new Set(getLegalMoves(game.currentFen))
    // One entry per distinct move (several viewers may have put forward the same one).
    const candidates: StrategyCandidate[] = aggregateCandidates(round.moveCandidates)
      .filter((c) => legal.has(c.canonicalUci))
      .map(({ candidateId, canonicalUci, san, submissionCount }) => ({ candidateId, canonicalUci, san, submissionCount }))

    const result =
      candidates.length === 0
        ? ({ selected: false, reason: 'no legal candidates' } as const)
        : await strategy.select({ roundId, fen: game.currentFen, ply: round.ply, candidates })

    if (!result.selected) {
      await this.finishRound(roundId, 'CLOSED', 'EXPIRED', { reason: result.reason })
      return { outcome: 'NO_CANDIDATES', roundId }
    }
    if (!legal.has(result.canonicalUci)) {
      await this.skipRound(roundId, 'INVALID_SELECTION')
      return { outcome: 'INVALID_SELECTION', roundId }
    }

    const san = parseMove(result.canonicalUci, game.currentFen).san
    const updated = await this.prisma.round.updateMany({
      where: { id: roundId, status: 'CLOSED' },
      data: {
        status: 'SUBMITTING',
        selectedMove: result.canonicalUci,
        resultJson: {
          reason: result.reason,
          candidateId: result.candidateId,
          fenBefore: game.currentFen,
        },
      },
    })
    if (updated.count !== 1) {
      throw new InvalidRoundStateError(roundId, (await this.getRound(roundId)).status, ['CLOSED'])
    }
    await this.emitClosed(await this.getRound(roundId), san)
    return {
      outcome: 'SELECTED',
      roundId,
      gameId: game.id,
      uci: result.canonicalUci,
      san,
      fen: game.currentFen,
    }
  }

  /**
   * Called when a round's deadline arrives (by the round's timer, or by the game loop after a
   * restart). If the audience has put no move forward and a grace period is configured, the round
   * is extended once; otherwise it is closed. Does nothing if the deadline has not arrived or the
   * round is no longer open, so any number of callers may race.
   */
  async settleDeadline(roundId: string, graceMs = 0, timerFired = false): Promise<SettleDeadlineResult> {
    const round = await this.getRound(roundId)
    // A timer that has fired is the deadline, even if the clock disagrees by a millisecond.
    const early = !timerFired && round.closesAt !== null && round.closesAt.getTime() > this.now().getTime()
    if (round.status !== 'OPEN' || early) {
      return { action: 'NONE', round }
    }
    if (graceMs > 0 && !wasExtended(round) && (await this.audienceCandidateCount(roundId)) === 0) {
      const extended = await this.extendRound(roundId, graceMs)
      if (extended) return { action: 'EXTENDED', round: extended }
      // Someone else got there first. If they extended it, the new deadline is still ahead: leave it be.
      const fresh = await this.getRound(roundId)
      if (fresh.status !== 'OPEN' || (fresh.closesAt && fresh.closesAt.getTime() > this.now().getTime())) {
        return { action: 'NONE', round: fresh }
      }
    }
    return { action: 'CLOSED', round: await this.closeRound(roundId) }
  }

  /**
   * Gives an OPEN round `byMs` more time, once. Returns null if it was already extended, is no
   * longer open, or another caller changed it first.
   */
  async extendRound(roundId: string, byMs: number): Promise<Round | null> {
    const round = await this.getRound(roundId)
    if (round.status !== 'OPEN' || wasExtended(round)) return null
    const closesAt = new Date(Math.max(this.now().getTime(), round.closesAt?.getTime() ?? 0) + byMs)
    const updated = await this.prisma.round.updateMany({
      // Matching the old deadline means only one of several simultaneous extenders can win.
      where: { id: roundId, status: 'OPEN', closesAt: round.closesAt },
      data: { closesAt, resultJson: { extended: true, extendedByMs: byMs } },
    })
    if (updated.count !== 1) return null
    await this.armTimer(roundId, closesAt, 0) // the grace period is not extended again
    const extended = await this.getRound(roundId)
    const game = await this.prisma.game.findUnique({ where: { id: extended.gameId }, select: { sessionId: true } })
    if (game) this.emit({ type: 'round.extended', sessionId: game.sessionId, roundId, closesAt: closesAt.toISOString() })
    return extended
  }

  private async audienceCandidateCount(roundId: string): Promise<number> {
    return this.prisma.moveCandidate.count({
      where: { roundId, valid: true, NOT: { viewerId: { startsWith: BOT_VIEWER_PREFIX } } },
    })
  }

  private armTimer(roundId: string, closesAt: Date, graceMs: number): Promise<void> {
    return this.timer.start(roundId, closesAt, () => {
      this.settleDeadline(roundId, graceMs, true).catch(() => {
        // The timer has no caller to report to; the round stays OPEN and the next
        // syncPosition or an explicit closeRound will resolve it.
      })
    })
  }

  /** SUBMITTING → CONFIRMED. Idempotent for a round that is already CONFIRMED. */
  async confirmRound(roundId: string): Promise<Round> {
    const result = await this.prisma.round.updateMany({
      where: { id: roundId, status: 'SUBMITTING' },
      data: { status: 'CONFIRMED' },
    })
    const round = await this.getRound(roundId)
    if (result.count === 1) {
      await this.emitClosed(round)
    } else if (round.status !== 'CONFIRMED') {
      throw new InvalidRoundStateError(roundId, round.status, ['SUBMITTING', 'CONFIRMED'])
    }
    return round
  }

  /**
   * Gives up on an active round (OPEN, CLOSED or SUBMITTING): marks it SKIPPED, invalidates its
   * candidates, and stops its timer. No-op if the round is already finished.
   */
  async skipRound(roundId: string, reason: string): Promise<Round> {
    const round = await this.getRound(roundId)
    if (!ACTIVE_ROUND_STATUSES.includes(round.status as RoundStatus)) return round
    return this.finishRound(roundId, round.status as RoundStatus, 'SKIPPED', { reason })
  }

  /**
   * Records the game's latest position, reconciling any active round with it.
   *
   * - A round still collecting (OPEN/CLOSED) whose ply no longer matches is SKIPPED and its
   *   candidates invalidated: the streamer moved (or the game changed) under it.
   * - A SUBMITTING round whose move now appears in the position is CONFIRMED; if the position
   *   moved on without it, the round is SKIPPED.
   */
  async syncPosition(gameId: string, fen: string): Promise<SyncPositionResult> {
    const game = await this.getGame(gameId)
    await this.prisma.game.update({
      where: { id: gameId },
      data: { currentFen: fen, lastPlatformEventAt: this.now() },
    })

    const result: SyncPositionResult = { confirmedRoundId: null, skippedRoundIds: [] }
    const round = await this.getActiveRound(gameId)
    if (!round) return result

    const ply = plyOf(fen)
    if (round.status === 'SUBMITTING') {
      if (ply === round.ply) return result // our move has not shown up yet
      const fenBefore = readFenBefore(round) ?? game.currentFen
      if (round.selectedMove && sameBoard(applyMove(fenBefore, round.selectedMove), fen)) {
        await this.confirmRound(round.id)
        result.confirmedRoundId = round.id
      } else {
        await this.skipRound(round.id, 'POSITION_DIVERGED')
        result.skippedRoundIds.push(round.id)
      }
      return result
    }

    if (ply !== round.ply) {
      await this.skipRound(round.id, 'POSITION_CHANGED')
      result.skippedRoundIds.push(round.id)
    }
    return result
  }

  /**
   * Looks for an existing round on this ply (returns it if it is OPEN) or for a different active
   * round that conflicts. The round for this ply is read first, in one lookup: with two concurrent
   * openers, reading "any active round" first and "this ply" second can straddle the other's commit
   * and report an OPEN round of the same ply as a conflict.
   */
  private async findOpenOrConflict(gameId: string, ply: number): Promise<{ round: Round | null; nextAttempt: number }> {
    const latest = await this.prisma.round.findFirst({ where: { gameId, ply }, orderBy: { attempt: 'desc' } })
    if (latest) {
      if (latest.status === 'OPEN') return { round: latest, nextAttempt: latest.attempt }
      // Only a move that Lichess refused earns the audience another go at the same ply.
      if (!wasRejectedByLichess(latest)) {
        throw new RoundConflictError(gameId, `Game ${gameId} already had a round for ply ${ply} (${latest.status})`)
      }
      if (latest.attempt >= MAX_ROUND_ATTEMPTS) {
        throw new RoundConflictError(gameId, `Lichess refused ${latest.attempt} moves in a row for ply ${ply}`)
      }
    }
    const active = await this.getActiveRound(gameId)
    if (active) {
      // (An opener that commits after the lookup above shows up here, on the same ply.)
      if (active.ply === ply && active.status === 'OPEN') return { round: active, nextAttempt: active.attempt }
      throw new RoundConflictError(gameId, `Game ${gameId} already has a ${active.status} round for ply ${active.ply}`)
    }
    return { round: null, nextAttempt: (latest?.attempt ?? 0) + 1 }
  }

  private async finishRound(
    roundId: string,
    from: RoundStatus,
    to: 'EXPIRED' | 'SKIPPED',
    detail: Record<string, unknown>,
  ): Promise<Round> {
    const updated = await this.prisma.round.updateMany({
      where: { id: roundId, status: from },
      data: { status: to, closesAt: this.now(), resultJson: detail as Prisma.InputJsonValue },
    })
    await this.timer.cancel(roundId)
    if (updated.count === 1 && to === 'SKIPPED') {
      // Candidates stay for the audit trail but can never be selected.
      await this.prisma.moveCandidate.updateMany({ where: { roundId }, data: { valid: false } })
    }
    const round = await this.getRound(roundId)
    if (updated.count === 1) await this.emitClosed(round)
    return round
  }

  private async emitClosed(round: Round, selectedSan: string | null = null): Promise<void> {
    const game = await this.prisma.game.findUnique({
      where: { id: round.gameId },
      select: { sessionId: true },
    })
    if (!game) return
    this.emit({
      type: 'round.closed',
      sessionId: game.sessionId,
      roundId: round.id,
      status: round.status as RoundStatus,
      selectedMove: round.selectedMove,
      selectedSan,
    })
  }

  private emit(event: GameManagerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // A failing listener must not break round bookkeeping.
      }
    }
  }
}

function wasRejectedByLichess(round: Round): boolean {
  const json = round.resultJson
  return round.status === 'SKIPPED' && !!json && typeof json === 'object' && !Array.isArray(json) && json.reason === 'LICHESS_REJECTED'
}

function wasExtended(round: Round): boolean {
  const json = round.resultJson
  return !!json && typeof json === 'object' && !Array.isArray(json) && json.extended === true
}

function readFenBefore(round: Round): string | null {
  const json = round.resultJson
  if (json && typeof json === 'object' && !Array.isArray(json) && typeof json.fenBefore === 'string') {
    return json.fenBefore
  }
  return null
}

/** Compares piece placement, side to move and castling rights; ignores clocks and en-passant. */
function sameBoard(a: string, b: string): boolean {
  const key = (fen: string) => fen.split(' ').slice(0, 3).join(' ')
  return key(a) === key(b)
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002'
}
