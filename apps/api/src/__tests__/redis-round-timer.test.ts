import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { createRedis } from '../infra/redis.js'
import { RedisRoundTimer } from '../game/redis-round-timer.js'

const redis = createRedis(process.env.REDIS_URL ?? 'redis://localhost:6379')
const ids: string[] = []
const newId = () => {
  const id = `test-${process.pid}-${Date.now()}-${ids.length}`
  ids.push(id)
  return id
}

afterAll(async () => {
  await redis.del(...ids.map((id) => `crowdchess:round-deadline:${id}`))
  redis.disconnect()
})

describe('RedisRoundTimer', () => {
  let timer: RedisRoundTimer
  beforeAll(() => {
    timer = new RedisRoundTimer(redis)
  })

  it('fires at the deadline and records it in Redis with an expiry', async () => {
    const id = newId()
    const fired = vi.fn()
    await timer.start(id, new Date(Date.now() + 50), fired)

    const stored = await redis.get(`crowdchess:round-deadline:${id}`)
    expect(stored).not.toBeNull()
    expect(await redis.pttl(`crowdchess:round-deadline:${id}`)).toBeGreaterThan(0)

    await vi.waitFor(() => expect(fired).toHaveBeenCalledTimes(1), { timeout: 1000 })
  })

  it('does not fire after cancel, and removes the Redis key', async () => {
    const id = newId()
    const fired = vi.fn()
    await timer.start(id, new Date(Date.now() + 50), fired)
    await timer.cancel(id)
    await new Promise((r) => setTimeout(r, 150))
    expect(fired).not.toHaveBeenCalled()
    expect(await redis.exists(`crowdchess:round-deadline:${id}`)).toBe(0)
  })

  it('restarting a round replaces its earlier timer', async () => {
    const id = newId()
    const first = vi.fn()
    const second = vi.fn()
    await timer.start(id, new Date(Date.now() + 50), first)
    await timer.start(id, new Date(Date.now() + 50), second)
    await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(1), { timeout: 1000 })
    expect(first).not.toHaveBeenCalled()
  })

  it('stopAll clears pending timers', async () => {
    const id = newId()
    const fired = vi.fn()
    await timer.start(id, new Date(Date.now() + 50), fired)
    timer.stopAll()
    await new Promise((r) => setTimeout(r, 150))
    expect(fired).not.toHaveBeenCalled()
  })
})
