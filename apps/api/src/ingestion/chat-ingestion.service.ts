import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import {
  isTransient,
  YoutubeChatEndedError,
  streamChat,
  type ChatMessage,
  type ChatStreamOptions,
  type YoutubeClient,
} from '@crowdchess/adapters-youtube'
import type { RoundUpdatedEvent, WSEvent } from '@crowdchess/contracts'
import { CandidatePipeline, ChatCommandParser } from '@crowdchess/game-core'
import { ORCHESTRATOR_OPTIONS } from '../config/config.js'
import { EventBus } from '../events/event-bus.service.js'
import type { ChatIngestionPort } from '../orchestrator/game-loop.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { RedisService } from '../redis/redis.service.js'
import { YoutubeService } from '../youtube/youtube.service.js'
import { AuditService } from '../security/audit.service.js'
import { RedisRateLimiter } from '../security/redis-rate-limiter.js'
import { sanitizeDisplayName } from '../security/sanitize.js'
import { RedisDedupCache } from './redis-dedup-cache.js'

export interface IngestionOptions {
  /** Passed to the chat stream (poll interval floor, backoff, retries before giving up a stream). */
  stream?: Pick<ChatStreamOptions, 'minIntervalMs' | 'maxIntervalMs' | 'maxConsecutiveFailures' | 'backoff'>
  /** How many times a chat stream that gave up is reopened before ingestion stops for good. */
  maxRestarts?: number
  restartBackoffMs?: number
  /** Dashboards are told about candidate changes at most this often. */
  publishIntervalMs?: number
  /** Redis key prefix for the duplicate cache. Tests give each app its own. */
  dedupPrefix?: string
  /** Backstop limits kept in Redis (hold across workers): per viewer and per session. */
  viewerLimit?: { limit: number; windowMs: number }
  sessionLimit?: { limit: number; windowMs: number }
  /** Redis key prefix for those limits. */
  rateLimitPrefix?: string
}

interface Run {
  sessionId: string
  abort: AbortController
  parser: ChatCommandParser
  pipeline: CandidatePipeline
  /** The round the parser's rate-limit history belongs to. */
  roundId?: string
  /**
   * The open round and its position, remembered so a busy chat costs no lookups. Forgotten when a
   * round or the position changes (dashboard events) or when the pipeline says the round is over;
   * the pipeline re-checks inside its lock, so a stale entry can only cause a rejection.
   */
  openRound?: { id: string; fen: string }
  dirtyRoundId?: string
  publishTimer?: ReturnType<typeof setTimeout>
}

/**
 * Reads a session's YouTube live chat and turns messages into move candidates for the open round.
 *
 * Messages are looked at only while a round is open: anything that arrives with no open round is
 * dropped before parsing. Each accepted candidate marks the round "dirty"; a `round.updated` event
 * is then published, at most once per `publishIntervalMs`, so a flood of chat does not flood
 * dashboards. The chat stream deals with polling intervals, rate limits and short outages; if it
 * gives up, it is reopened with backoff, and only a permanent condition (chat ended or disabled,
 * access revoked, quota spent) or too many restarts stops ingestion. The game carries on either way.
 */
@Injectable()
export class ChatIngestionService implements ChatIngestionPort, OnModuleDestroy {
  private readonly logger = new Logger('ChatIngestion')
  private readonly runs = new Map<string, Run>()
  private readonly cache: RedisDedupCache
  private readonly limiter: RedisRateLimiter
  private readonly limits: { viewer: { limit: number; windowMs: number }; session: { limit: number; windowMs: number } }
  private readonly flooded = new Map<string, number>() // session -> when it was last reported
  private readonly gaveUp: Array<(sessionId: string, info: { reason: string; ended: boolean }) => void> = []
  private readonly options: Required<Pick<IngestionOptions, 'maxRestarts' | 'restartBackoffMs' | 'publishIntervalMs'>> & IngestionOptions

  constructor(
    private readonly prisma: PrismaService,
    private readonly youtube: YoutubeService,
    private readonly bus: EventBus,
    redis: RedisService,
    private readonly audit: AuditService,
    @Inject(ORCHESTRATOR_OPTIONS) options: { ingestion?: IngestionOptions },
  ) {
    const o = options.ingestion ?? {}
    this.cache = new RedisDedupCache(redis.client, o.dedupPrefix)
    this.limiter = new RedisRateLimiter(redis.client, o.rateLimitPrefix ?? 'crowdchess:rl:chat:')
    // Per viewer: well above what the parser lets through in a round, so honest viewers never meet it.
    this.limits = { viewer: o.viewerLimit ?? { limit: 20, windowMs: 10_000 }, session: o.sessionLimit ?? { limit: 300, windowMs: 1_000 } }
    this.options = { maxRestarts: 8, restartBackoffMs: 2_000, publishIntervalMs: 250, ...o }
    this.offEvents = this.bus.subscribe((event) => this.onEvent(event))
  }

  private readonly offEvents: () => void

  onGaveUp(handler: (sessionId: string, info: { reason: string; ended: boolean }) => void): void {
    this.gaveUp.push(handler)
  }

  isActive(sessionId: string): boolean {
    return this.runs.has(sessionId)
  }

  async start(sessionId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (this.runs.has(sessionId)) return { ok: true }

    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { streamerUserId: true, youtubeBroadcastId: true },
    })
    if (!session?.youtubeBroadcastId) return { ok: false, reason: 'the session has no YouTube broadcast selected' }

    let client: YoutubeClient | null
    let liveChatId: string | null | undefined
    try {
      client = await this.youtube.clientForUser(session.streamerUserId)
      if (!client) return { ok: false, reason: 'no active YouTube connection; connect your channel again' }
      const broadcasts = await client.listBroadcasts()
      liveChatId = broadcasts.find((b) => b.id === session.youtubeBroadcastId)?.liveChatId
    } catch (err) {
      return { ok: false, reason: `YouTube is not reachable: ${(err as Error).message}` }
    }
    if (!liveChatId) return { ok: false, reason: 'the selected broadcast was not found or has no live chat' }

    const run: Run = {
      sessionId,
      abort: new AbortController(),
      parser: new ChatCommandParser(),
      pipeline: new CandidatePipeline(this.prisma, { cache: this.cache }),
    }
    this.runs.set(sessionId, run)
    void this.follow(run, client, liveChatId)
    return { ok: true }
  }

  stop(sessionId: string): void {
    const run = this.runs.get(sessionId)
    if (!run) return
    run.abort.abort()
    if (run.publishTimer) clearTimeout(run.publishTimer)
    this.runs.delete(sessionId)
  }

  /** Publishes pending candidate changes right now. */
  async flush(sessionId: string): Promise<void> {
    const run = this.runs.get(sessionId)
    if (!run?.dirtyRoundId) return
    if (run.publishTimer) clearTimeout(run.publishTimer)
    run.publishTimer = undefined
    await this.publishUpdate(run)
  }

  onModuleDestroy(): void {
    this.offEvents()
    for (const id of [...this.runs.keys()]) this.stop(id)
  }

  // ─── Following the chat ───

  private async follow(run: Run, client: YoutubeClient, liveChatId: string): Promise<void> {
    let restarts = 0
    let firstStream = true
    while (!run.abort.signal.aborted) {
      try {
        const messages = streamChat(client, liveChatId, {
          signal: run.abort.signal,
          // Chat from before the session started is not an answer to anything. After a restart the
          // gap must be read, and the checks on message id and send time keep that safe.
          skipExisting: firstStream,
          onRetry: (i) => this.logger.warn(`Session ${run.sessionId}: YouTube chat retry ${i.attempt} in ${i.delayMs}ms`),
          ...this.options.stream,
        })
        firstStream = false
        for await (const message of messages) {
          restarts = 0
          await this.handle(run, message).catch((err: Error) => this.logger.error(`Session ${run.sessionId}: ${err.message}`))
        }
      } catch (err) {
        if (run.abort.signal.aborted) return
        firstStream = false
        if (!isTransient(err) || ++restarts > this.options.maxRestarts) {
          const reason = (err as Error).message
          this.logger.warn(`Session ${run.sessionId}: stopped following YouTube chat: ${reason}`)
          this.stop(run.sessionId)
          for (const handler of this.gaveUp) handler(run.sessionId, { reason, ended: err instanceof YoutubeChatEndedError })
          return
        }
        const delay = Math.min(30_000, this.options.restartBackoffMs * 2 ** (restarts - 1))
        this.logger.warn(`Session ${run.sessionId}: YouTube chat dropped (${(err as Error).message}); reconnecting in ${delay}ms`)
        await sleep(delay, run.abort.signal)
      }
    }
  }

  private async handle(run: Run, message: ChatMessage): Promise<void> {
    // Chat is untrusted input. Flood limits come first, so junk costs no database work at all.
    if (!(await this.withinLimits(run.sessionId, message.authorChannelId))) return

    // Only look at chat while a round is open.
    const round = await this.openRound(run)
    if (!round) return

    if (run.roundId !== round.id) {
      run.roundId = round.id
      run.parser.resetRateLimits() // each round is a fresh allowance
    }

    const parsed = run.parser.parse(
      {
        messageId: message.id,
        viewerId: message.authorChannelId,
        viewerDisplayName: sanitizeDisplayName(message.authorDisplayName ?? ''),
        text: message.text,
        publishedAt: message.publishedAt,
      },
      { fen: round.fen },
    )
    if (!parsed.ok) return // chatter, or an attempt that failed; nothing to store

    const outcome = await run.pipeline.processSubmission(parsed, round.id)
    if (outcome.result === 'ACCEPTED') this.markDirty(run, round.id)
    // The pipeline checked inside its lock: if the round is over, stop using the remembered one.
    else if ((outcome.result === 'REJECTED_ROUND_CLOSED' || outcome.result === 'REJECTED_STALE') && run.openRound?.id === round.id) run.openRound = undefined
  }

  /** The session's open round with its position: remembered, or looked up (two queries) when not known. */
  private async openRound(run: Run): Promise<{ id: string; fen: string } | null> {
    if (run.openRound) return run.openRound
    const game = await this.prisma.game.findFirst({
      where: { sessionId: run.sessionId, status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
    })
    const round = game ? await this.prisma.round.findFirst({ where: { gameId: game.id, status: 'OPEN' }, select: { id: true } }) : null
    if (!game || !round) return null
    run.openRound = { id: round.id, fen: game.currentFen }
    return run.openRound
  }

  /** Round and position changes make the remembered round out of date. */
  private onEvent(event: WSEvent): void {
    if (event.type !== 'round.opened' && event.type !== 'round.closed' && event.type !== 'game.state') return
    const run = this.runs.get(event.sessionId)
    if (run) run.openRound = undefined
  }

  /** False if this message pushes the viewer, or the whole chat, over its allowance. Fails open if Redis is down. */
  private async withinLimits(sessionId: string, viewerId: string): Promise<boolean> {
    try {
      const session = await this.limiter.hit(`session:${sessionId}`, this.limits.session.limit, this.limits.session.windowMs)
      if (!session.allowed) {
        this.reportFlood(sessionId, 'session', 'chat flood: the whole chat is over its limit')
        return false
      }
      const viewer = await this.limiter.hit(`viewer:${sessionId}:${viewerId}`, this.limits.viewer.limit, this.limits.viewer.windowMs)
      if (!viewer.allowed) {
        this.reportFlood(sessionId, `viewer:${viewerId}`, 'viewer is sending too fast')
        return false
      }
    } catch (err) {
      this.logger.error(`Chat rate limiter unavailable, letting the message through: ${(err as Error).message}`)
    }
    return true
  }

  /** One audit line per flood source per 30 seconds, so a flood does not become a log flood. */
  private reportFlood(sessionId: string, source: string, reason: string): void {
    const key = `${sessionId}:${source}`
    const last = this.flooded.get(key) ?? 0
    if (Date.now() - last < 30_000) return
    this.flooded.set(key, Date.now())
    if (this.flooded.size > 1000) this.flooded.clear()
    this.audit.record('chat.rate_limited', { sessionId, source, reason })
  }

  // ─── Telling dashboards ───

  private markDirty(run: Run, roundId: string): void {
    run.dirtyRoundId = roundId
    if (run.publishTimer) return
    run.publishTimer = setTimeout(() => {
      run.publishTimer = undefined
      void this.publishUpdate(run)
    }, this.options.publishIntervalMs)
    run.publishTimer.unref?.()
  }

  private async publishUpdate(run: Run): Promise<void> {
    const roundId = run.dirtyRoundId
    if (!roundId) return
    run.dirtyRoundId = undefined
    const candidates = await run.pipeline.getLegalCandidates(roundId)
    const event: RoundUpdatedEvent = {
      type: 'round.updated',
      sessionId: run.sessionId,
      roundId,
      candidates: candidates.map((c) => ({
        candidateId: c.candidateId,
        canonicalUci: c.canonicalUci,
        san: c.san,
        submissionCount: c.submissionCount,
      })),
      totalSubmissions: candidates.reduce((sum, c) => sum + c.submissionCount, 0),
    }
    await this.bus.publish(event)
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
    signal.addEventListener('abort', done, { once: true })
  })
}
