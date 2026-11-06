import { describe, it, expect, afterAll } from 'vitest'
import { createRedis } from '../infra/redis.js'
import { RedisDedupCache } from '../ingestion/redis-dedup-cache.js'

const redis = createRedis(process.env.REDIS_URL ?? 'redis://localhost:6379')
const prefix = `test:dedup:${process.pid}:${Date.now()}:`
const cache = new RedisDedupCache(redis, prefix)

afterAll(async () => {
  const keys = await redis.keys(`${prefix}*`)
  if (keys.length) await redis.del(...keys)
  redis.disconnect()
})

describe('RedisDedupCache', () => {
  it('remembers keys and expires them', async () => {
    expect(await cache.has('a')).toBe(false)
    await cache.add('a', 80)
    expect(await cache.has('a')).toBe(true)
    expect(await cache.has('b')).toBe(false)
    await new Promise((r) => setTimeout(r, 150))
    expect(await cache.has('a')).toBe(false)
  })

  it('is shared between instances (workers)', async () => {
    await cache.add('shared', 5000)
    expect(await new RedisDedupCache(redis, prefix).has('shared')).toBe(true)
  })

  it('keeps keys under its prefix', async () => {
    await cache.add('x', 5000)
    expect(await redis.exists(`${prefix}x`)).toBe(1)
  })
})
