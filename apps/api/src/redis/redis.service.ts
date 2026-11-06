import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common'
import type { Config } from '@crowdchess/config'
import type { Redis } from 'ioredis'
import { APP_CONFIG } from '../config/config.js'
import { createRedis } from '../infra/redis.js'

/** Owns the Redis connections. Pub/sub needs its own connection, created with `createSubscriber`. */
@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis
  private readonly subscribers: Redis[] = []

  constructor(@Inject(APP_CONFIG) private readonly config: Config) {
    this.client = createRedis(config.REDIS_URL)
  }

  /** A dedicated connection for SUBSCRIBE; a subscribed connection cannot run other commands. */
  createSubscriber(): Redis {
    const subscriber = createRedis(this.config.REDIS_URL, { maxRetriesPerRequest: null })
    this.subscribers.push(subscriber)
    return subscriber
  }

  async onModuleDestroy(): Promise<void> {
    for (const subscriber of this.subscribers) subscriber.disconnect()
    this.client.disconnect()
  }
}
