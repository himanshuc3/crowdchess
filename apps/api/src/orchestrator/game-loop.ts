import {
  isFinishedStatus,
  LichessAuthError,
  LichessError,
  LichessNotFoundError,
  LichessRequestError,
  type GameAdapter,
  type GameStreamEvent,
  type IncomingEvent,
  type LichessGameStatus,
} from '@crowdchess/adapters-lichess'
import { isCheck, isCheckmate, isGameOver, isStalemate, parseMove, replayMoves, whoseTurn } from '@crowdchess/chess'
import { SessionSettingsSchema, type GameMode, type SessionSettings, type SessionStatus, type WSEvent } from '@crowdchess/contracts'
import type { Game, PrismaClient, Round } from '@crowdchess/database'
import { createStrategy } from '@crowdchess/modes'
import {
  BOT_VIEWER_PREFIX,
  ConcurrentTransitionError,
  eventsToReach,
  GameManager,
  InvalidTransitionError,
  isTerminal,
  MAX_ROUND_ATTEMPTS,
  MoveOutbox,
  RoundConflictError,
  ScoreService,
  SessionNotFoundError,
  SessionStateService,
  type SessionEvent,
} from '@crowdchess/game-core'
import { chooseHardcodedMove, firstCandidateStrategy } from './hardcoded-bot.js'

export interface LoopLogger {
  log(message: string): void
  warn(message: string): void
  error(message: string): void
  debug(message: string): void
}

/** Follows a session's YouTube chat and feeds submissions into the open round. */
export interface ChatIngestionPort {
  /** Starts following the session's broadcast chat. Resolves once attached, or says why it could not. */
  start(sessionId: string): Promise<{ ok: true } | { ok: false; reason: string }>
  stop(sessionId: string): void
  /** True while the chat is being followed, so rounds should stay open for the audience. */
  isActive(sessionId: string): boolean
  /** Publishes any candidate changes not yet sent to dashboards (called just before a round closes). */
  flush(sessionId: string): Promise<void>
  /**
   * Registers a handler for when following the chat ended without anyone asking (the broadcast
   * finished, access was revoked, or YouTube kept failing). `ended` is true if the broadcast is over.
   */
  onGaveUp?(handler: (sessionId: string, info: { reason: string; ended: boolean }) => void): void
}

/** Resuming is not possible right now; the message says why and what to do. */
export class ResumeBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ResumeBlockedError'
  }
}

export interface GameLoopDeps {
  prisma: PrismaClient
  /** Null when no Lichess token is configured: sessions can be set up but never reach a game. */
  adapter: GameAdapter | null
  state: SessionStateService
  manager: GameManager
  outbox: MoveOutbox
  /** Battle Royale scoring. Optional: without it, confirmed rounds simply score nothing. */
  scores?: ScoreService
  publish: (event: WSEvent) => void | Promise<void>
  logger: LoopLogger
  /** First wait before re-sending a move after a transient failure; doubles each time. Default 5 s. */
  retryDelayMs?: number
  /** Longest wait between re-sends. Default 60 s. */
  maxRetryDelayMs?: number
  /** Failed sends in a row after which the session pauses for the streamer. Default 8 (about 4 minutes). */
  maxSendAttempts?: number
  /** How long to wait before reopening a Lichess game stream that gave up. */
  streamRetryMs?: number
  /** Absent when YouTube chat is not available; rounds then close immediately with the bot's move. */
  ingestion?: ChatIngestionPort
}

/** What Lichess last said about one game. */
interface Snapshot {
  initialFen: string | null
  moves: string[]
  status: LichessGameStatus
  winner?: 'white' | 'black'
  whiteId?: string
  blackId?: string
}

/** One running game. Work for a game goes through `enqueue`, so it never overlaps. */
interface GameRun {
  sessionId: string
  lichessGameId: string
  abort: AbortController
  queue: Promise<void>
  last?: Snapshot
  timers: Set<ReturnType<typeof setTimeout>>
  /** The round whose deadline is currently scheduled, so it is scheduled once. */
  deadlineFor?: string
  /** A confirmed round whose points could not be recorded; tried again at the next reconcile. */
  unscoredRound?: string
  /** Sends of the current move that failed in a row (network trouble); the pause resets it. */
  sendFailures?: number
  stopped: boolean
}

/**
 * The streamer-versus-bot game loop (Phase 1: the bot plays hardcoded moves).
 *
 * Lichess is authoritative. Every `gameFull`/`gameState` is turned into a snapshot and passed to
 * `reconcile`, which brings our records (game position, round, move command, session status) in
 * line with it, and then, if it is the bot's turn, takes the next step: open a round, put forward
 * the bot's move, select it, record it in the outbox, send it. Each step checks the state it
 * finds first, so reconcile can run again after a crash or a reconnect and carry on from where
 * things stand.
 */
export class GameLoop {
  private readonly runs = new Map<string, GameRun>()
  private readonly pendingChallenges = new Map<string, string>() // lichess game id -> session id
  private readonly stopController = new AbortController()
  private incoming?: Promise<void>
  private botId?: string

  constructor(private readonly deps: GameLoopDeps) {
    deps.ingestion?.onGaveUp?.((sessionId, info) => {
      void this.onChatLost(sessionId, info).catch((err: Error) => deps.logger.error(`Session ${sessionId}: ${err.message}`))
    })
  }

  // ─── Lifecycle ───

  /** Starts listening for challenges and resumes games that were in progress. */
  async start(): Promise<void> {
    const { adapter, logger } = this.deps
    if (!adapter) {
      logger.warn('LICHESS_BOT_TOKEN is not set: sessions will wait for a challenge that cannot arrive')
      return
    }
    await this.recover()
    this.incoming = this.incomingLoop(this.stopController.signal)
  }

  async stop(): Promise<void> {
    this.stopController.abort()
    const runs = [...this.runs.values()]
    for (const run of runs) this.stopRun(run)
    await Promise.allSettled([this.incoming, ...runs.map((r) => r.queue)])
  }

  /** Whether a game stream is currently attached for this session. */
  isRunning(sessionId: string): boolean {
    return this.runs.has(sessionId)
  }

  // ─── Session events (from REST or other workers) ───

  /**
   * START (or a RESUME back into setup) was applied. With a YouTube broadcast selected, attach to its
   * chat first; otherwise there is nothing to connect and setup moves straight on to Lichess.
   */
  async onSessionStarted(sessionId: string): Promise<void> {
    const session = await this.deps.prisma.session.findUnique({ where: { id: sessionId }, select: { youtubeBroadcastId: true } })
    const { ingestion } = this.deps
    if (!session?.youtubeBroadcastId || !ingestion) {
      await this.apply(sessionId, { type: 'YOUTUBE_CONNECTED' }, 'no YouTube broadcast selected: audience chat is not used')
      return
    }
    const attached = await ingestion.start(sessionId)
    if (attached.ok) {
      await this.apply(sessionId, { type: 'YOUTUBE_CONNECTED' }, `following the chat of broadcast ${session.youtubeBroadcastId}`)
    } else {
      this.deps.logger.warn(`Session ${sessionId}: could not attach to YouTube chat: ${attached.reason}`)
      await this.apply(sessionId, { type: 'FAIL' }, `could not attach to YouTube chat: ${attached.reason}`)
    }
  }

  /** The session was paused: stop reading chat (rounds already open keep their deadline). */
  onSessionPaused(sessionId: string): void {
    this.deps.ingestion?.stop(sessionId)
  }

  /**
   * The YouTube chat is gone and could not be brought back. A game that carries on without its
   * audience would just be the bot playing alone, so the session is paused and the streamer decides:
   * resume once the chat works again, or stop. If the broadcast itself has ended there is nothing
   * to come back to, so the session is stopped.
   */
  async onChatLost(sessionId: string, info: { reason: string; ended: boolean }): Promise<void> {
    const { logger } = this.deps
    if (info.ended) {
      logger.warn(`Session ${sessionId}: the broadcast ended; stopping the session`)
      await this.apply(sessionId, { type: 'ABORT' }, `the YouTube broadcast ended (${info.reason})`)
    } else {
      logger.warn(`Session ${sessionId}: lost the YouTube chat; pausing until the streamer resumes`)
      await this.apply(sessionId, { type: 'PAUSE' }, `lost the YouTube chat: ${info.reason}. Fix the connection, then resume.`)
    }
  }

  /** The session was aborted or failed: stop following its game and end the game on Lichess. */
  async onSessionEnded(sessionId: string, reason: string): Promise<void> {
    const run = this.runs.get(sessionId)
    if (run) this.stopRun(run)
    this.deps.ingestion?.stop(sessionId)

    const game = await this.deps.prisma.game.findFirst({ where: { sessionId, status: 'ACTIVE' } })
    if (!game) return
    const active = await this.deps.manager.getActiveRound(game.id)
    if (active) {
      await this.deps.manager.skipRound(active.id, reason)
      await this.deps.outbox.markFailed(active.id, reason)
    }
    await this.deps.prisma.game.update({ where: { id: game.id }, data: { status: 'ABORTED' } })

    // Best effort: leave Lichess tidy. A game with fewer than two moves can be aborted; later it is a resignation.
    if (game.platformGameId && this.deps.adapter) {
      const moved = run?.last?.moves.length ?? 0
      try {
        await (moved < 2 ? this.deps.adapter.abort(game.platformGameId) : this.deps.adapter.resign(game.platformGameId))
      } catch (err) {
        this.deps.logger.warn(`Could not end Lichess game ${game.platformGameId}: ${(err as Error).message}`)
      }
    }
  }

  /** Resumes a paused session, telling the state machine whose turn it is. */
  async resume(sessionId: string): Promise<void> {
    const status = await this.deps.state.getState(sessionId)
    // The audience comes first: resuming without the chat would leave the bot playing alone.
    const { ingestion } = this.deps
    const wantsChat = status.status === 'PAUSED' && status.pausedFrom !== null && status.pausedFrom !== 'CONNECTING_YOUTUBE'
    const broadcast = wantsChat ? (await this.deps.prisma.session.findUnique({ where: { id: sessionId }, select: { youtubeBroadcastId: true } }))?.youtubeBroadcastId : null
    if (broadcast && ingestion && !ingestion.isActive(sessionId)) {
      const attached = await ingestion.start(sessionId)
      if (!attached.ok) throw new ResumeBlockedError(`The YouTube chat is not available yet: ${attached.reason}`)
    }
    const game = await this.deps.prisma.game.findFirst({ where: { sessionId, status: 'ACTIVE' } })
    const inGame = status.pausedFrom !== null && ['GAME_READY', 'STREAMER_TURN', 'AUDIENCE_TURN', 'MOVE_SUBMITTING'].includes(status.pausedFrom)
    if (inGame && game) {
      const botTurn = whoseTurn(game.currentFen) === game.botColor
      await this.deps.state.apply(sessionId, { type: 'RESUME', turn: botTurn ? 'AUDIENCE' : 'STREAMER' }, 'streamer pressed Resume')
    } else {
      await this.deps.state.apply(sessionId, { type: 'RESUME' }, 'streamer pressed Resume')
    }
    const run = this.runs.get(sessionId)
    if (run?.last) {
      const snapshot = run.last
      this.enqueue(run, () => this.reconcile(run, snapshot))
    }
  }

  // ─── Incoming events (challenges, game starts) ───

  /**
   * Picks up what a previous process left running. Chat is followed only in memory, so it has to be
   * attached again here, before the game is followed: otherwise the first rounds would see no
   * audience and the bot would play its own moves. A session whose chat cannot be reattached is
   * paused with the reason (the streamer resumes once YouTube works). Sessions that were still
   * connecting to YouTube carry on with that step.
   */
  private async recover(): Promise<void> {
    const { prisma, logger } = this.deps
    const games = await prisma.game.findMany({
      where: {
        status: 'ACTIVE',
        platformGameId: { not: null },
        session: { status: { in: ['GAME_READY', 'STREAMER_TURN', 'AUDIENCE_TURN', 'MOVE_SUBMITTING', 'PAUSED'] } },
      },
      include: { session: { select: { status: true, youtubeBroadcastId: true } } },
    })
    const waiting = await prisma.session.findMany({
      where: { status: 'WAITING_FOR_LICHESS_CHALLENGE', youtubeBroadcastId: { not: null } },
      select: { id: true, status: true, youtubeBroadcastId: true },
    })
    const connecting = await prisma.session.findMany({ where: { status: 'CONNECTING_YOUTUBE' }, select: { id: true } })

    await Promise.all([
      ...games.map(async (game) => {
        await this.reattachChat(game.sessionId, game.session)
        logger.log(`Resuming game ${game.platformGameId} for session ${game.sessionId}`)
        this.startRun(game.sessionId, game.platformGameId!)
      }),
      ...waiting.map((session) => this.reattachChat(session.id, session)),
      ...connecting.map(({ id }) =>
        this.onSessionStarted(id).catch((err: Error) => logger.error(`Session ${id}: could not finish connecting to YouTube: ${err.message}`)),
      ),
    ])
  }

  /** After a restart: follows the session's chat again, or pauses the session if that is not possible. */
  private async reattachChat(sessionId: string, session: { status: string; youtubeBroadcastId: string | null }): Promise<void> {
    const { ingestion, logger } = this.deps
    if (!ingestion || !session.youtubeBroadcastId || session.status === 'PAUSED' || ingestion.isActive(sessionId)) return
    let attached: { ok: true } | { ok: false; reason: string }
    try {
      attached = await ingestion.start(sessionId)
    } catch (err) {
      attached = { ok: false, reason: (err as Error).message }
    }
    if (attached.ok) {
      logger.log(`Session ${sessionId}: following the YouTube chat again after a restart`)
      return
    }
    logger.warn(`Session ${sessionId}: could not reattach the YouTube chat after a restart: ${attached.reason}`)
    await this.apply(sessionId, { type: 'PAUSE' }, `could not reattach the YouTube chat after a restart: ${attached.reason}. Fix the connection, then resume.`).catch(
      (err: Error) => logger.error(`Session ${sessionId}: ${err.message}`),
    )
  }

  private async incomingLoop(signal: AbortSignal): Promise<void> {
    try {
      for await (const event of this.deps.adapter!.streamIncomingEvents(signal)) {
        try {
          await this.handleIncoming(event)
        } catch (err) {
          this.deps.logger.error(`Failed to handle ${event.type}: ${(err as Error).message}`)
        }
      }
    } catch (err) {
      if (!signal.aborted) this.deps.logger.error(`Lichess event stream stopped: ${(err as Error).message}`)
    }
  }

  private async handleIncoming(event: IncomingEvent): Promise<void> {
    const { adapter, prisma } = this.deps
    if (!adapter) return

    if (event.type === 'challenge') {
      const sessionId = event.variant === 'standard' ? await this.findSessionForChallenge(event.challenger.id) : null
      if (!sessionId) {
        const why = event.variant === 'standard' ? 'no session is waiting for a challenge from this player' : `variant ${event.variant} is not supported`
        this.deps.logger.log(`Declining challenge ${event.challengeId}: ${why}`)
        await adapter.declineChallenge(event.challengeId, event.variant === 'standard' ? 'generic' : 'standard').catch(() => {})
        return
      }
      this.pendingChallenges.set(event.challengeId, sessionId)
      try {
        await adapter.acceptChallenge(event.challengeId)
      } catch (err) {
        this.pendingChallenges.delete(event.challengeId)
        this.deps.logger.warn(`Could not accept challenge ${event.challengeId}: ${(err as Error).message}`)
        return
      }
      // Lichess uses the challenge id as the game id. Record it now so a restart can find the game.
      await prisma.game.create({ data: { sessionId, platformGameId: event.challengeId } })
      await this.apply(sessionId, { type: 'CHALLENGE_ACCEPTED' }, `challenge ${event.challengeId} from ${event.challenger.name} accepted`)
      return
    }

    if (event.type === 'gameStart') {
      const sessionId = this.pendingChallenges.get(event.gameId) ?? (await this.sessionForGame(event.gameId))
      this.pendingChallenges.delete(event.gameId)
      if (!sessionId || this.runs.has(sessionId)) return
      this.startRun(sessionId, event.gameId)
    }
  }

  /**
   * The waiting session this challenger is for: the oldest one whose streamer proved this Lichess
   * account. A challenge from anyone else is declined, so nobody can take over a waiting session.
   * (Lichess ids are the lowercase usernames.)
   */
  private async findSessionForChallenge(challengerId: string): Promise<string | null> {
    const challenger = challengerId.toLowerCase()
    if (!challenger) return null
    const waiting = await this.deps.prisma.session.findMany({
      where: { status: 'WAITING_FOR_LICHESS_CHALLENGE' },
      orderBy: { createdAt: 'asc' },
    })
    const wanted = (s: { settingsJson: unknown }) =>
      ((s.settingsJson as Partial<SessionSettings> | null)?.streamerLichessUsername ?? '').toLowerCase()
    return waiting.find((s) => wanted(s) === challenger)?.id ?? null
  }

  private async sessionForGame(lichessGameId: string): Promise<string | null> {
    const game = await this.deps.prisma.game.findFirst({
      where: { platformGameId: lichessGameId, status: 'ACTIVE' },
      select: { sessionId: true },
    })
    return game?.sessionId ?? null
  }

  // ─── One game ───

  private startRun(sessionId: string, lichessGameId: string): void {
    if (this.runs.has(sessionId)) return
    const run: GameRun = {
      sessionId,
      lichessGameId,
      abort: new AbortController(),
      queue: Promise.resolve(),
      timers: new Set(),
      stopped: false,
    }
    this.runs.set(sessionId, run)
    void this.followGame(run)
  }

  private stopRun(run: GameRun): void {
    run.stopped = true
    run.abort.abort()
    for (const timer of run.timers) clearTimeout(timer)
    run.timers.clear()
    if (this.runs.get(run.sessionId) === run) this.runs.delete(run.sessionId)
  }

  /** Runs `work` after everything queued before it; failures are logged, not propagated. */
  private enqueue(run: GameRun, work: () => Promise<void>): Promise<void> {
    run.queue = run.queue.then(async () => {
      if (run.stopped) return
      try {
        await work()
      } catch (err) {
        this.deps.logger.error(`Game ${run.lichessGameId}: ${(err as Error).stack ?? (err as Error).message}`)
      }
    })
    return run.queue
  }

  /**
   * Follows the game until it is over. The adapter already reconnects with backoff (each reconnect
   * begins with a fresh `gameFull`, which `reconcile` turns back into the truth). If it gives up
   * the session is paused, since nobody can tell what Lichess is doing, and the stream is reopened
   * at a slower pace until it works again (or the session ends). Revoked access or a vanished game
   * cannot be fixed by waiting, so those fail the session.
   */
  private async followGame(run: GameRun): Promise<void> {
    const { adapter, logger } = this.deps
    try {
      while (!run.stopped) {
        try {
          for await (const event of adapter!.streamGame(run.lichessGameId, run.abort.signal)) {
            await this.enqueue(run, () => this.onGameEvent(run, event))
            if (run.stopped) break
          }
          return // the game is over, or we were stopped
        } catch (err) {
          if (run.abort.signal.aborted) return
          const message = (err as Error).message
          if (err instanceof LichessAuthError || err instanceof LichessNotFoundError || !(err instanceof LichessError)) {
            logger.error(`Game stream for ${run.lichessGameId} failed for good: ${message}`)
            await this.apply(run.sessionId, { type: 'FAIL' }, `lost the Lichess game stream: ${message}`)
            return
          }
          logger.warn(`Game stream for ${run.lichessGameId} gave up (${message}); pausing and trying again`)
          await this.apply(run.sessionId, { type: 'PAUSE' }, `lost the connection to Lichess: ${message}. Waiting for it to come back.`)
          await sleep(this.deps.streamRetryMs ?? 10_000, run.abort.signal)
        }
      }
    } finally {
      this.stopRun(run)
    }
  }

  private async onGameEvent(run: GameRun, event: GameStreamEvent): Promise<void> {
    if (event.type === 'gameFull') {
      run.last = {
        initialFen: event.initialFen,
        moves: event.moves,
        status: event.status,
        winner: event.winner,
        whiteId: event.white?.id,
        blackId: event.black?.id,
      }
    } else if (event.type === 'gameState') {
      run.last = { ...(run.last ?? { initialFen: null }), moves: event.moves, status: event.status, winner: event.winner }
    } else {
      if (event.type === 'opponentGone') this.deps.logger.log(`Game ${run.lichessGameId}: opponent ${event.gone ? 'left' : 'is back'}`)
      return
    }
    await this.reconcile(run, run.last)
  }

  /** Brings our records in line with Lichess's snapshot, then takes the bot's next step if it is due. */
  private async reconcile(run: GameRun, snapshot: Snapshot): Promise<void> {
    const { prisma, manager, outbox, state } = this.deps
    const session = await prisma.session.findUnique({ where: { id: run.sessionId } })
    if (!session || isTerminal(session.status as SessionStatus)) {
      this.stopRun(run)
      return
    }

    const game = await this.ensureGame(run, snapshot)
    const replay = replayMoves(snapshot.initialFen, snapshot.moves)
    await prisma.gameEvent.create({
      data: {
        gameId: game.id,
        eventType: snapshot.moves.length === 0 ? 'GAME_FULL' : 'GAME_STATE',
        payloadJson: { moves: snapshot.moves, status: snapshot.status, ...(snapshot.winner ? { winner: snapshot.winner } : {}) },
        platformEventAt: new Date(),
      },
    })

    // Finished: record it, close out anything open, and end the session.
    if (isFinishedStatus(snapshot.status)) {
      const active = await manager.getActiveRound(game.id)
      if (active) {
        await manager.skipRound(active.id, `game ended (${snapshot.status})`)
        await outbox.markFailed(active.id, `game ended (${snapshot.status})`)
      }
      await prisma.game.update({
        where: { id: game.id },
        data: { currentFen: replay.fen, status: snapshot.status === 'aborted' || snapshot.status === 'noStart' ? 'ABORTED' : 'COMPLETED', lastPlatformEventAt: new Date() },
      })
      await this.publishGameState(session.id, game.id, replay, true)
      await this.apply(session.id, { type: 'GAME_ENDED' }, `game ended: ${snapshot.status}${snapshot.winner ? `, ${snapshot.winner} won` : ''}`)
      this.deps.ingestion?.stop(session.id)
      this.stopRun(run)
      return
    }

    // The position is authoritative: store it, and settle any round it affects.
    const synced = await manager.syncPosition(game.id, replay.fen)
    for (const roundId of synced.skippedRoundIds) await outbox.markFailed(roundId, 'position changed under the move')
    await this.publishGameState(session.id, game.id, replay, false)
    if (synced.confirmedRoundId) {
      const round = await manager.getRound(synced.confirmedRoundId)
      await outbox.markConfirmed(round.id)
      const uci = round.selectedMove!
      await this.deps.publish({
        type: 'move.confirmed',
        sessionId: session.id,
        gameId: game.id,
        roundId: round.id,
        moveUci: uci,
        moveSan: replay.san.at(-1) ?? uci,
        fen: replay.fen,
      })
      await this.scoreRound(run, session.id, round.id)
    } else if (run.unscoredRound) {
      await this.scoreRound(run, session.id, run.unscoredRound)
    }

    const current = await state.getState(session.id)
    if (current.status === 'PAUSED') return // keep recording the game, but do not act

    const botTurn = whoseTurn(replay.fen) === game.botColor
    const active = await manager.getActiveRound(game.id)
    const waitingOnLichess = botTurn && active?.status === 'SUBMITTING'
    const target: SessionStatus = !botTurn ? 'STREAMER_TURN' : waitingOnLichess ? 'MOVE_SUBMITTING' : 'AUDIENCE_TURN'
    if (!(await this.drive(session.id, target))) return

    if (botTurn) await this.playBotTurn(run, game, replay.fen)
  }

  /** Battle Royale: pay the viewers who proposed the move that Lichess just confirmed, and tell dashboards. */
  private async scoreRound(run: GameRun, sessionId: string, roundId: string): Promise<void> {
    const { scores, publish, logger } = this.deps
    if (!scores) return
    try {
      const result = await scores.awardRound(roundId)
      if (run.unscoredRound === roundId) run.unscoredRound = undefined
      if (result && result.awards.length > 0) {
        logger.log(`Round ${roundId}: ${result.awards.length} viewer(s) scored`)
        await publish({ type: 'leaderboard.updated', sessionId, entries: result.leaderboard })
      }
    } catch (err) {
      // The move is already played; a scoring hiccup must not disturb the game. It is retried at the next reconcile.
      run.unscoredRound = roundId
      logger.error(`Round ${roundId}: could not award points: ${(err as Error).message}`)
    }
  }

  /**
   * Takes the bot's next step. Safe to repeat from any point.
   *
   * With the YouTube chat attached the round stays open for the round duration and this returns,
   * to be called again at the deadline. Without it (or once the deadline has passed) the round is
   * closed, the move is selected, recorded in the outbox and sent. If nobody put a move forward,
   * the hardcoded bot move is added so the game still goes on.
   */
  private async playBotTurn(run: GameRun, game: Game, fen: string): Promise<void> {
    const { manager, outbox, ingestion } = this.deps
    const live = ingestion?.isActive(run.sessionId) ?? false
    const settings = await this.settingsOf(run.sessionId)
    const graceMs = live ? settings.gracePeriodSeconds * 1000 : 0

    let round: Round | null = await manager.getActiveRound(game.id)
    if (!round) {
      try {
        const durationMs = live ? settings.roundDurationSeconds * 1000 : 1_000
        round = (await manager.openRound(game.id, { durationMs, graceMs })).round
      } catch (err) {
        if (err instanceof RoundConflictError) {
          this.deps.logger.warn(`Game ${run.lichessGameId}: ${err.message}; waiting for Lichess`)
          return
        }
        throw err
      }
    }

    if (round.status === 'OPEN') {
      if (live && round.closesAt && round.closesAt.getTime() > Date.now()) {
        this.scheduleDeadline(run, round)
        return
      }
      await ingestion?.flush(run.sessionId)
      if (live) {
        // At the deadline: close, or give a round nobody has answered its one grace period.
        const settled = await manager.settleDeadline(round.id, graceMs)
        round = await manager.getRound(round.id)
        if (settled.action === 'EXTENDED' || round.status === 'OPEN') {
          this.scheduleDeadline(run, round)
          return
        }
      } else {
        round = await manager.closeRound(round.id)
      }
    }

    if (round.status === 'CLOSED') {
      if (!(await this.ensureCandidate(run, round, fen, live, settings))) return
      const strategy = createStrategy(round.mode as GameMode, settings) ?? firstCandidateStrategy
      const result = await manager.selectMove(round.id, strategy)
      if (result.outcome !== 'SELECTED' && result.outcome !== 'ALREADY_SELECTED') {
        this.deps.logger.warn(`Game ${run.lichessGameId}: round ${round.id} ended without a move (${result.outcome})`)
        return
      }
      round = await manager.getRound(round.id)
    }

    if (round.status !== 'SUBMITTING' || !round.selectedMove) return
    if (!(await this.drive(run.sessionId, 'MOVE_SUBMITTING'))) return
    await outbox.enqueue({ roundId: round.id, gameId: game.id, uci: round.selectedMove })
    await this.dispatch(run, round.id)
  }

  /**
   * Makes sure the closed round has something to select. If the audience put nothing forward (even
   * after the grace period), the session's `noProposalBehavior` decides: SKIP lets CrowdChess play its
   * own move (chess has no pass, and it must be a legal one), ABORT ends the session.
   * Returns false if the session was ended instead.
   */
  private async ensureCandidate(run: GameRun, round: Round, fen: string, live: boolean, settings: SessionSettings): Promise<boolean> {
    const { prisma } = this.deps
    if ((await prisma.moveCandidate.count({ where: { roundId: round.id, valid: true } })) > 0) return true

    if (live && settings.noProposalBehavior === 'ABORT') {
      this.deps.logger.log(`Round ${round.id}: the audience put no move forward; aborting the session as configured`)
      await this.apply(run.sessionId, { type: 'ABORT' }, 'no audience moves after the grace period (noProposalBehavior is ABORT)')
      return false
    }
    const uci = chooseHardcodedMove(fen)
    if (!uci) return true // no legal move; Lichess will end the game
    if (live) this.deps.logger.log(`Round ${round.id}: no audience moves, playing the bot's own (${uci})`)
    await prisma.moveCandidate.upsert({
      where: { roundId_viewerId_canonicalUci: { roundId: round.id, viewerId: `${BOT_VIEWER_PREFIX}fallback`, canonicalUci: uci } },
      create: { roundId: round.id, viewerId: `${BOT_VIEWER_PREFIX}fallback`, canonicalUci: uci, san: parseMove(uci, fen).san },
      update: {},
    })
    return true
  }

  /** Arranges for the round to be finished when its time is up. */
  private scheduleDeadline(run: GameRun, round: Round): void {
    if (run.deadlineFor === round.id) return
    run.deadlineFor = round.id
    const delay = Math.max(0, (round.closesAt?.getTime() ?? Date.now()) - Date.now())
    const timer = setTimeout(() => {
      run.timers.delete(timer)
      void this.enqueue(run, () => this.onRoundDeadline(run, round.id))
    }, delay + 20) // a hair after the manager's own timer, which only closes the round
    timer.unref?.()
    run.timers.add(timer)
  }

  private async onRoundDeadline(run: GameRun, roundId: string): Promise<void> {
    const { prisma, manager, state } = this.deps
    if (run.deadlineFor === roundId) run.deadlineFor = undefined
    const round = await manager.getRound(roundId)
    if (round.status !== 'OPEN' && round.status !== 'CLOSED') return // already settled (skipped, confirmed, …)
    if ((await state.getState(run.sessionId)).status === 'PAUSED') return // resume picks it up
    const game = await prisma.game.findUnique({ where: { id: round.gameId } })
    if (!game || game.status !== 'ACTIVE') return
    await this.playBotTurn(run, game, game.currentFen)
  }

  private async settingsOf(sessionId: string): Promise<SessionSettings> {
    const session = await this.deps.prisma.session.findUnique({ where: { id: sessionId }, select: { settingsJson: true } })
    return SessionSettingsSchema.parse(session?.settingsJson ?? {})
  }

  /** Sends a PENDING command to Lichess. Anything else (already sent, confirmed, failed) is left alone. */
  private async dispatch(run: GameRun, roundId: string): Promise<void> {
    const { adapter, outbox, manager, logger } = this.deps
    const command = await outbox.get(roundId)
    if (!command || command.status !== 'PENDING') return

    try {
      await adapter!.submitMove(run.lichessGameId, command.uci)
      run.sendFailures = 0
      await outbox.markSent(roundId)
    } catch (err) {
      const message = (err as Error).message
      if (err instanceof LichessRequestError) {
        // Lichess refused the move (illegal, or not our turn): it will not succeed on retry.
        // A refusal can be the answer to a resend of a move that had in fact gone through (our first
        // attempt timed out, the stream has since shown it). Only a command still waiting is really refused.
        if ((await outbox.get(roundId))?.status !== 'PENDING') {
          logger.log(`Game ${run.lichessGameId}: ${command.uci} was refused, but the game already moved on`)
          return
        }
        logger.warn(`Game ${run.lichessGameId}: Lichess rejected ${command.uci}: ${message}`)
        await outbox.markFailed(roundId, message)
        const rejected = await manager.skipRound(roundId, 'LICHESS_REJECTED')
        if (rejected.attempt >= MAX_ROUND_ATTEMPTS) {
          // Asking the audience again would only get the same refusal. A person has to look.
          await this.apply(run.sessionId, { type: 'FAIL' }, `Lichess refused ${rejected.attempt} moves in a row (last: ${command.uci}: ${message})`)
          return
        }
        await this.apply(run.sessionId, { type: 'MOVE_REJECTED' }, `Lichess rejected ${command.uci}: ${message}`)
        // Still the bot's turn: reconcile with Lichess, which opens a fresh round if that is still so.
        if (run.last) {
          const snapshot = run.last
          void this.enqueue(run, () => this.reconcile(run, snapshot))
        }
      } else if (err instanceof LichessAuthError || err instanceof LichessNotFoundError) {
        logger.error(`Game ${run.lichessGameId}: cannot send move: ${message}`)
        await outbox.markFailed(roundId, message)
        await this.apply(run.sessionId, { type: 'FAIL' }, `cannot send moves to Lichess: ${message}`)
      } else {
        // Network trouble or Lichess down. The command stays PENDING and is tried again, waiting
        // longer each time. If Lichess stays unreachable the session pauses so the streamer knows
        // (the bot's clock is running); resuming sends the same move again.
        await outbox.recordRetryableError(roundId, message)
        const failures = (run.sendFailures ?? 0) + 1
        if (failures >= (this.deps.maxSendAttempts ?? 8)) {
          run.sendFailures = 0 // resuming starts a fresh series of attempts
          logger.warn(`Game ${run.lichessGameId}: sending ${command.uci} failed ${failures} times in a row; pausing`)
          await this.apply(run.sessionId, { type: 'PAUSE' }, `Lichess is unreachable: sending ${command.uci} failed ${failures} times in a row (last: ${message}). The move will be sent on resume.`)
          return
        }
        run.sendFailures = failures
        const delay = Math.min(this.deps.maxRetryDelayMs ?? 60_000, (this.deps.retryDelayMs ?? 5_000) * 2 ** (failures - 1))
        logger.warn(`Game ${run.lichessGameId}: sending ${command.uci} failed, retrying in ${delay}ms: ${message}`)
        const timer = setTimeout(() => {
          run.timers.delete(timer)
          void this.enqueue(run, () => this.dispatch(run, roundId))
        }, delay)
        timer.unref?.()
        run.timers.add(timer)
      }
    }
  }

  // ─── Helpers ───

  private async ensureGame(run: GameRun, snapshot: Snapshot): Promise<Game> {
    const { prisma, adapter } = this.deps
    let game = await prisma.game.findFirst({
      where: { sessionId: run.sessionId, platformGameId: run.lichessGameId },
      orderBy: { createdAt: 'desc' },
    })
    game ??= await prisma.game.create({ data: { sessionId: run.sessionId, platformGameId: run.lichessGameId } })

    // The first gameFull tells us which colour the bot has.
    if (snapshot.whiteId && snapshot.blackId) {
      this.botId ??= (await adapter!.getAccount()).id
      const botColor = snapshot.whiteId === this.botId ? 'white' : 'black'
      if (game.botColor !== botColor) game = await prisma.game.update({ where: { id: game.id }, data: { botColor } })
    }
    return game
  }

  private publishGameState(sessionId: string, gameId: string, replay: ReturnType<typeof replayMoves>, finished: boolean) {
    return this.deps.publish({
      type: 'game.state',
      sessionId,
      gameId,
      fen: replay.fen,
      turn: whoseTurn(replay.fen),
      moveList: replay.san,
      isCheck: isCheck(replay.fen),
      isCheckmate: isCheckmate(replay.fen),
      isStalemate: isStalemate(replay.fen),
      isGameOver: finished || isGameOver(replay.fen),
    })
  }

  /**
   * Moves the session through the game-loop events needed to reach `target`.
   * Returns false if it could not get there (paused, ended, or another writer changed it first),
   * in which case the caller should stop and let the next Lichess event drive things again.
   */
  private async drive(sessionId: string, target: SessionStatus): Promise<boolean> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await this.deps.state.getState(sessionId)
      if (current.status === target) return true
      const path = eventsToReach(current.status, target)
      if (!path || path.length === 0) return false
      try {
        await this.deps.state.apply(sessionId, { type: path[0] } as SessionEvent, 'following the Lichess game')
      } catch (err) {
        if (err instanceof ConcurrentTransitionError || err instanceof InvalidTransitionError) continue
        throw err
      }
    }
    return false
  }

  /** Applies one event, ignoring the case where the session has already moved on. */
  private async apply(sessionId: string, event: SessionEvent, reason: string): Promise<void> {
    try {
      await this.deps.state.apply(sessionId, event, reason)
    } catch (err) {
      if (err instanceof InvalidTransitionError || err instanceof ConcurrentTransitionError || err instanceof SessionNotFoundError) {
        this.deps.logger.debug(`Skipped ${event.type} for ${sessionId}: ${(err as Error).message}`)
        return
      }
      throw err
    }
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    timer.unref?.()
    signal.addEventListener('abort', done, { once: true })
  })
}
