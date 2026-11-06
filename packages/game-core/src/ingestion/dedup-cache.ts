/**
 * A fast "have we already stored this?" check in front of the database.
 *
 * It is only an optimisation. A hit means the item was stored earlier, so the database round trip
 * can be skipped; a miss (or a cache that is down) just means the database decides, and its unique
 * constraints remain the source of truth. Entries are added only after the database commit, so the
 * cache can never claim something was stored that was not.
 */
export interface DedupCache {
  has(key: string): Promise<boolean>
  add(key: string, ttlMs: number): Promise<void>
}

export class InMemoryDedupCache implements DedupCache {
  private readonly entries = new Map<string, number>()

  constructor(
    private readonly maxEntries = 50_000,
    private readonly now: () => number = Date.now,
  ) {}

  async has(key: string): Promise<boolean> {
    const expires = this.entries.get(key)
    if (expires === undefined) return false
    if (expires <= this.now()) {
      this.entries.delete(key)
      return false
    }
    return true
  }

  async add(key: string, ttlMs: number): Promise<void> {
    this.entries.set(key, this.now() + ttlMs)
    if (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value as string)
  }

  get size(): number {
    return this.entries.size
  }
}
