import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { WSEventSchema, type WSEvent } from '@crowdchess/contracts'
import type { Redis } from 'ioredis'
import { EVENT_CHANNEL } from '../config/config.js'
import { RedisService } from '../redis/redis.service.js'

export type EventHandler = (event: WSEvent) => void

/**
 * Carries dashboard events between API workers through Redis pub/sub.
 *
 * `publish` sends to Redis, never straight to local sockets: every worker, including the
 * publisher, receives the message from Redis and delivers it to its own WebSocket clients.
 * That way a single code path serves one worker or many.
 */
@Injectable()
export class EventBus implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventBus.name)
  private readonly handlers = new Set<EventHandler>()
  private subscriber!: Redis

  constructor(
    private readonly redis: RedisService,
    @Inject(EVENT_CHANNEL) private readonly channel: string,
  ) {}

  async onModuleInit(): Promise<void> {
    this.subscriber = this.redis.createSubscriber()
    this.subscriber.on('message', (_channel: string, raw: string) => this.dispatch(raw))
    await this.subscriber.subscribe(this.channel)
  }

  async onModuleDestroy(): Promise<void> {
    await this.subscriber?.unsubscribe(this.channel).catch(() => {})
  }

  /** Validates against the shared contract and publishes. Invalid events are logged and dropped. */
  async publish(event: WSEvent): Promise<void> {
    const parsed = WSEventSchema.safeParse(event)
    if (!parsed.success) {
      this.logger.error(`Dropping invalid ${(event as { type?: string }).type} event: ${parsed.error.message}`)
      return
    }
    await this.redis.client.publish(this.channel, JSON.stringify(parsed.data))
  }

  /** Receives every event on the channel (from any worker). Returns an unsubscribe function. */
  subscribe(handler: EventHandler): () => void {
    this.handlers.add(handler)
    return () => this.handlers.delete(handler)
  }

  private dispatch(raw: string): void {
    let event: WSEvent
    try {
      event = WSEventSchema.parse(JSON.parse(raw))
    } catch (err) {
      this.logger.warn(`Ignoring malformed event on ${this.channel}: ${(err as Error).message}`)
      return
    }
    for (const handler of this.handlers) {
      try {
        handler(event)
      } catch (err) {
        this.logger.error(`Event handler failed: ${(err as Error).message}`)
      }
    }
  }
}
