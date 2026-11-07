import { randomUUID } from 'node:crypto'
import type { Redis } from 'ioredis'

export type RedisRateLimitResult = { allowed: true } | { allowed: false; retryAfterMs: number }

/**
 * Sliding-window limiter kept in Redis, so the limit holds across workers and restarts.
 * One sorted set per key holds the time of each allowed hit; the check-and-record runs as a single
 * Lua script, so concurrent callers cannot both squeeze through the last slot. Refused attempts are
 * not recorded: waiting out `retryAfterMs` always works.
 */
const SCRIPT = `
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - window)
if redis.call('ZCARD', KEYS[1]) >= limit then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2]) + window - now}
end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('PEXPIRE', KEYS[1], window)
return {1, 0}
`

export class RedisRateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = 'crowdchess:rl:',
    private readonly now: () => number = Date.now,
  ) {}

  async hit(key: string, limit: number, windowMs: number): Promise<RedisRateLimitResult> {
    const [allowed, retryAfter] = (await this.redis.eval(SCRIPT, 1, this.prefix + key, this.now(), windowMs, limit, randomUUID())) as [number, number]
    return allowed === 1 ? { allowed: true } : { allowed: false, retryAfterMs: Math.max(1, retryAfter) }
  }
}
