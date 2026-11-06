import type { RoundTimer } from '@crowdchess/game-core'
import type { Redis } from 'ioredis'

const key = (roundId: string) => `crowdchess:round-deadline:${roundId}`

/**
 * Round deadlines: an in-process timer fires the close, and the deadline is also written to Redis
 * (with an expiry just past the deadline) so other workers and a restarted process can see which
 * rounds were pending. The database remains the source of truth; closing is idempotent, so two
 * workers acting on the same deadline is harmless.
 */
export class RedisRoundTimer implements RoundTimer {
  private readonly handles = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private readonly redis: Redis) {}

  async start(roundId: string, closesAt: Date, onExpire: () => void): Promise<void> {
    this.clear(roundId)
    const delay = Math.max(0, closesAt.getTime() - Date.now())
    const handle = setTimeout(() => {
      this.handles.delete(roundId)
      onExpire()
    }, delay)
    handle.unref?.()
    this.handles.set(roundId, handle)
    await this.redis.set(key(roundId), closesAt.toISOString(), 'PX', delay + 60_000)
  }

  async cancel(roundId: string): Promise<void> {
    this.clear(roundId)
    await this.redis.del(key(roundId))
  }

  /** Clears local timers on shutdown. */
  stopAll(): void {
    for (const id of [...this.handles.keys()]) this.clear(id)
  }

  private clear(roundId: string): void {
    const handle = this.handles.get(roundId)
    if (handle) clearTimeout(handle)
    this.handles.delete(roundId)
  }
}
