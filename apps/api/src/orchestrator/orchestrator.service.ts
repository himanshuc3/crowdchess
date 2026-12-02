import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { LichessClient, LichessGameAdapter, type GameAdapter, type LichessClientOptions, type LichessGameAdapterOptions } from '@crowdchess/adapters-lichess'
import type { Config } from '@crowdchess/config'
import { GameManager, MoveOutbox, ScoreService, SessionStateService } from '@crowdchess/game-core'
import { APP_CONFIG, ORCHESTRATOR_OPTIONS } from '../config/config.js'
import { EventBus } from '../events/event-bus.service.js'
import { ChatIngestionService, type IngestionOptions } from '../ingestion/chat-ingestion.service.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { GameLoop } from './game-loop.js'

export interface OrchestratorOptions {
  adapterOptions?: LichessGameAdapterOptions
  /** HTTP client tuning (tests turn retries down). */
  clientOptions?: Partial<Omit<LichessClientOptions, 'token'>>
  retryDelayMs?: number
  /** Longest wait between re-sends of a move (the wait doubles from retryDelayMs). */
  maxRetryDelayMs?: number
  /** Failed sends in a row after which the session pauses. */
  maxSendAttempts?: number
  /** Delay before reopening a Lichess game stream that gave up. */
  streamRetryMs?: number
  /** YouTube chat ingestion tuning (tests use fast polling). */
  ingestion?: IngestionOptions
  /** Replace the Lichess adapter (tests). */
  adapter?: GameAdapter
}

/** Nest wrapper that builds the game loop and connects it to session transitions. */
@Injectable()
export class OrchestratorService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('GameLoop')
  private readonly loop: GameLoop
  private off?: () => void
  private readonly adapter: GameAdapter | null
  private botName?: string

  constructor(
    prisma: PrismaService,
    private readonly state: SessionStateService,
    manager: GameManager,
    outbox: MoveOutbox,
    scores: ScoreService,
    bus: EventBus,
    ingestion: ChatIngestionService,
    @Inject(APP_CONFIG) config: Config,
    @Inject(ORCHESTRATOR_OPTIONS) options: OrchestratorOptions,
  ) {
    const adapter =
      options.adapter ??
      (config.LICHESS_BOT_TOKEN
        ? new LichessGameAdapter(
            new LichessClient({ token: config.LICHESS_BOT_TOKEN, baseUrl: config.LICHESS_BASE_URL, ...options.clientOptions }),
            options.adapterOptions ?? {
              onReconnect: (i) => this.logger.warn(`Reconnecting ${i.stream} (attempt ${i.attempt}) in ${i.delayMs}ms`),
            },
          )
        : null)
    this.adapter = adapter
    this.loop = new GameLoop({
      prisma,
      adapter,
      state,
      manager,
      outbox,
      scores,
      publish: (event) => bus.publish(event),
      logger: this.logger,
      retryDelayMs: options.retryDelayMs,
      maxRetryDelayMs: options.maxRetryDelayMs,
      maxSendAttempts: options.maxSendAttempts,
      streamRetryMs: options.streamRetryMs,
      ingestion,
    })
  }

  async onApplicationBootstrap(): Promise<void> {
    this.off = this.state.onTransition((record) => {
      const run = (work: Promise<void>) => work.catch((err: Error) => this.logger.error(`${record.event} for ${record.sessionId}: ${err.message}`))
      // Also after a RESUME back into setup: a pause can land before the setup step ran.
      if (record.event === 'START' || (record.event === 'RESUME' && record.to === 'CONNECTING_YOUTUBE')) {
        run(this.loop.onSessionStarted(record.sessionId))
      }
      if (record.event === 'PAUSE') this.loop.onSessionPaused(record.sessionId)
      if (record.event === 'ABORT' || record.event === 'FAIL') run(this.loop.onSessionEnded(record.sessionId, record.reason ?? record.event))
    })
    await this.loop.start().catch((err: Error) => this.logger.error(`Game loop failed to start: ${err.message}`))
  }

  async onModuleDestroy(): Promise<void> {
    this.off?.()
    await this.loop.stop()
  }

  /**
   * The Lichess username the bot plays as, so the streamer knows whom to challenge. Remembered after the
   * first lookup. Null when no bot is configured or Lichess cannot be reached right now (asked again next time).
   */
  async botUsername(): Promise<string | null> {
    if (!this.adapter) return null
    if (this.botName) return this.botName
    try {
      this.botName = (await this.adapter.getAccount()).username
      return this.botName
    } catch (err) {
      this.logger.warn(`Could not look up the bot account: ${(err as Error).message}`)
      return null
    }
  }

  resume(sessionId: string): Promise<void> {
    return this.loop.resume(sessionId)
  }

  isFollowingGame(sessionId: string): boolean {
    return this.loop.isRunning(sessionId)
  }
}
