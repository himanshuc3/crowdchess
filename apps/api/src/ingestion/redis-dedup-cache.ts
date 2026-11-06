import type { DedupCache } from '@crowdchess/game-core'
import type { Redis } from 'ioredis'

/** Dedup cache in Redis, shared by every API worker. Keys expire on their own. */
export class RedisDedupCache implements DedupCache {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = 'crowdchess:dedup:',
  ) {}

  async has(key: string): Promise<boolean> {
    return (await this.redis.exists(this.prefix + key)) === 1
  }

  async add(key: string, ttlMs: number): Promise<void> {
    await this.redis.set(this.prefix + key, '1', 'PX', ttlMs)
  }
}
