import type { MoveCommand, PrismaClient } from '@crowdchess/database'

export type MoveCommandStatus = 'PENDING' | 'SENT' | 'CONFIRMED' | 'FAILED'

/**
 * The durable record of the move the bot is about to play.
 *
 * The command is written when a move is selected and before it is sent to Lichess, so a crash
 * between the two leaves a PENDING row to resume from. `roundId` is unique: a round can never
 * produce a second command, which is what keeps "one round, at most one bot move" true even if
 * selection or dispatch is retried.
 */
export class MoveOutbox {
  constructor(private readonly prisma: PrismaClient) {}

  /** Creates the command for a round, or returns the one that already exists. */
  async enqueue(input: { roundId: string; gameId: string; uci: string }): Promise<MoveCommand> {
    try {
      return await this.prisma.moveCommand.upsert({
        where: { roundId: input.roundId },
        create: { roundId: input.roundId, gameId: input.gameId, uci: input.uci },
        update: {}, // an existing command wins; never overwrite the move already chosen
      })
    } catch (err) {
      // Two callers can both find no row and both insert; the loser's unique-key error means the
      // winner's command exists, which is exactly what we wanted to return.
      if ((err as { code?: string }).code === 'P2002') {
        const existing = await this.prisma.moveCommand.findUnique({ where: { roundId: input.roundId } })
        if (existing) return existing
      }
      throw err
    }
  }

  get(roundId: string): Promise<MoveCommand | null> {
    return this.prisma.moveCommand.findUnique({ where: { roundId } })
  }

  /** Commands for the game that still need sending or confirming. */
  unfinished(gameId: string): Promise<MoveCommand[]> {
    return this.prisma.moveCommand.findMany({
      where: { gameId, status: { in: ['PENDING', 'SENT'] } },
      orderBy: { createdAt: 'asc' },
    })
  }

  /** PENDING → SENT. Returns false if it was no longer PENDING (someone else sent it). */
  async markSent(roundId: string): Promise<boolean> {
    const result = await this.prisma.moveCommand.updateMany({
      where: { roundId, status: 'PENDING' },
      data: { status: 'SENT', sentAt: new Date(), attempts: { increment: 1 }, lastError: null },
    })
    return result.count === 1
  }

  /** A send attempt failed but may be retried: stays PENDING. */
  async recordRetryableError(roundId: string, error: string): Promise<void> {
    await this.prisma.moveCommand.updateMany({
      where: { roundId, status: 'PENDING' },
      data: { attempts: { increment: 1 }, lastError: error.slice(0, 500) },
    })
  }

  /** Lichess refused the move. Terminal. */
  async markFailed(roundId: string, error: string): Promise<void> {
    await this.prisma.moveCommand.updateMany({
      where: { roundId, status: { in: ['PENDING', 'SENT'] } },
      data: { status: 'FAILED', lastError: error.slice(0, 500) },
    })
  }

  /** The move showed up in the game. Terminal. */
  async markConfirmed(roundId: string): Promise<void> {
    await this.prisma.moveCommand.updateMany({
      where: { roundId, status: { in: ['PENDING', 'SENT'] } },
      data: { status: 'CONFIRMED' },
    })
  }
}
