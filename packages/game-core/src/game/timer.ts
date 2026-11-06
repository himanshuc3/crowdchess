/**
 * Fires a callback when a round's deadline passes.
 *
 * The game manager only needs "call me at this time, or not at all". Production uses a
 * Redis-backed implementation (so a restarted process can find deadlines that were pending);
 * tests and the demo use InMemoryRoundTimer.
 */
export interface RoundTimer {
  start(roundId: string, closesAt: Date, onExpire: () => void): Promise<void>
  cancel(roundId: string): Promise<void>
}

export class InMemoryRoundTimer implements RoundTimer {
  private readonly handles = new Map<string, ReturnType<typeof setTimeout>>()

  async start(roundId: string, closesAt: Date, onExpire: () => void): Promise<void> {
    await this.cancel(roundId)
    const delay = Math.max(0, closesAt.getTime() - Date.now())
    const handle = setTimeout(() => {
      this.handles.delete(roundId)
      onExpire()
    }, delay)
    // A pending round deadline must not keep the process alive on its own.
    handle.unref?.()
    this.handles.set(roundId, handle)
  }

  async cancel(roundId: string): Promise<void> {
    const handle = this.handles.get(roundId)
    if (handle) clearTimeout(handle)
    this.handles.delete(roundId)
  }

  /** Number of deadlines currently pending. Useful in tests. */
  get pending(): number {
    return this.handles.size
  }
}
