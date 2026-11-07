import { rankScores, scoreRound, type Award, type RankedScore } from '@crowdchess/modes'
import type { PrismaClient } from '@crowdchess/database'
import { roundLockKey } from '../ingestion/pipeline.js'
import { BOT_VIEWER_PREFIX } from './manager.js'

export interface RoundAward {
  sessionId: string
  roundId: string
  /** Who scored in this round. Empty when nobody proposed the move that was played. */
  awards: Award[]
  /** The leaderboard after this round. */
  leaderboard: RankedScore[]
}

/** How many places the dashboard's leaderboard shows. */
export const LEADERBOARD_SIZE = 10

/**
 * Battle Royale scoring and the leaderboard.
 *
 * A round is scored once Lichess has confirmed the move: every viewer currently backing the move that
 * was played gets the points (`scoreRound`). Scoring a round is recorded on the round itself, in the
 * same transaction as the points, under the same per-round lock the candidate pipeline uses, so a
 * repeated confirmation (a restart, a reconnect, two workers) can never pay twice.
 */
export class ScoreService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Awards points for a confirmed Battle Royale round. Returns what was awarded, or null if there is
   * nothing to do: another mode, a round that is not confirmed, or one that was already scored.
   */
  async awardRound(roundId: string): Promise<RoundAward | null> {
    const scored = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${roundLockKey(roundId)}))`

      const round = await tx.round.findUnique({ where: { id: roundId }, include: { game: { select: { sessionId: true } } } })
      if (!round || round.mode !== 'BATTLE_ROYALE' || round.status !== 'CONFIRMED' || !round.selectedMove) return null
      const previous = isRecord(round.resultJson) ? round.resultJson : {}
      if (previous.scored === true) return null

      const sessionId = round.game.sessionId
      const backers = await tx.moveCandidate.findMany({
        where: { roundId, valid: true, canonicalUci: round.selectedMove },
        orderBy: { createdAt: 'asc' },
      })
      const names = await displayNames(tx, roundId, backers.map((b) => b.viewerId))
      const awards = scoreRound(backers.map((b) => ({ viewerId: b.viewerId, displayName: names.get(b.viewerId) ?? '' })), BOT_VIEWER_PREFIX)

      for (const a of awards) {
        await tx.score.upsert({
          where: { sessionId_viewerId: { sessionId, viewerId: a.viewerId } },
          create: { sessionId, viewerId: a.viewerId, viewerDisplayName: a.displayName, points: a.points },
          // A viewer's latest name wins, but an unknown name never erases a known one.
          update: { points: { increment: a.points }, ...(a.displayName ? { viewerDisplayName: a.displayName } : {}) },
        })
      }
      await tx.round.update({
        where: { id: roundId },
        data: { resultJson: { ...previous, scored: true, awarded: awards.map((a) => ({ viewerId: a.viewerId, points: a.points })) } },
      })
      return { sessionId, awards }
    })
    if (!scored) return null
    return { sessionId: scored.sessionId, roundId, awards: scored.awards, leaderboard: await this.leaderboard(scored.sessionId) }
  }

  /** The session's scores, best first. */
  async leaderboard(sessionId: string, limit = LEADERBOARD_SIZE): Promise<RankedScore[]> {
    const rows = await this.prisma.score.findMany({ where: { sessionId } })
    return rankScores(rows, limit)
  }
}

type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]

/** The name each viewer used most recently in this round's chat. */
async function displayNames(tx: Tx, roundId: string, viewerIds: string[]): Promise<Map<string, string>> {
  const events = await tx.chatEvent.findMany({
    where: { roundId, viewerPlatformId: { in: viewerIds } },
    select: { viewerPlatformId: true, viewerDisplayName: true },
    orderBy: { receivedAt: 'desc' },
  })
  const names = new Map<string, string>()
  for (const e of events) if (e.viewerDisplayName && !names.has(e.viewerPlatformId)) names.set(e.viewerPlatformId, e.viewerDisplayName)
  return names
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
