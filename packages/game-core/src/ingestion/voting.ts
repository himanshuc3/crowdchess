import { plyOf } from '@crowdchess/chess'
import { SessionSettingsSchema } from '@crowdchess/contracts'
import type { PrismaClient } from '@crowdchess/database'
import { aggregateCandidates } from './candidates.js'
import type { ParsedVote } from './parser.js'
import { roundLockKey } from './pipeline.js'

export type VoteOutcome =
  /** The viewer had no vote in this round and now has one. */
  | { result: 'VOTED'; canonicalUci: string; san: string }
  /** The viewer moved their vote from `previousUci`. */
  | { result: 'CHANGED'; canonicalUci: string; san: string; previousUci: string }
  /** The viewer already voted for this move. */
  | { result: 'UNCHANGED'; canonicalUci: string; san: string }
  | {
      result:
        | 'ROUND_CLOSED'
        | 'STALE'
        | 'DUPLICATE'
        | 'NO_SUCH_CANDIDATE'
        | 'VOTE_LOCKED'
        | 'NOT_VOTING'
      reason: string
    }

/**
 * Records audience votes for Democracy rounds: one vote per viewer per round, changeable until the
 * round closes (unless the session turns vote changes off). Votes and proposals share a per-round
 * lock, so tallies are exact while chat is arriving.
 */
export class VoteService {
  constructor(private readonly prisma: PrismaClient) {}

  async castVote(vote: ParsedVote, roundId: string): Promise<VoteOutcome> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${roundLockKey(roundId)}))`

      const round = await tx.round.findUnique({
        where: { id: roundId },
        include: { game: { include: { session: { select: { settingsJson: true } } } } },
      })
      if (!round || round.status !== 'OPEN') return { result: 'ROUND_CLOSED', reason: 'The round is no longer open' }
      if (round.mode !== 'DEMOCRACY') return { result: 'NOT_VOTING', reason: 'This round does not use voting' }
      if (round.game.status !== 'ACTIVE' || plyOf(round.game.currentFen) !== round.ply) {
        return { result: 'STALE', reason: 'The position has changed since this round opened' }
      }
      if (vote.publishedAt.getTime() < round.opensAt.getTime()) return { result: 'STALE', reason: 'Sent before this round opened' }
      if (await tx.chatEvent.findUnique({ where: { platformMessageId: vote.messageId } })) {
        return { result: 'DUPLICATE', reason: 'This message was already processed' }
      }

      // Votes go to a move, however many viewers proposed it: use the aggregated list.
      const candidates = aggregateCandidates(
        await tx.moveCandidate.findMany({ where: { roundId, valid: true }, orderBy: { createdAt: 'asc' } }),
      )
      const target =
        vote.target.type === 'index' ? candidates[vote.target.index - 1] : candidates.find((c) => c.canonicalUci === (vote.target as { canonicalUci: string }).canonicalUci)
      if (!target) return { result: 'NO_SUCH_CANDIDATE', reason: 'No such candidate in this round' }

      const settings = SessionSettingsSchema.parse(round.game.session.settingsJson ?? {})
      const existing = await tx.vote.findUnique({
        where: { roundId_viewerId: { roundId, viewerId: vote.viewerId } },
        include: { candidate: { select: { canonicalUci: true } } },
      })
      const audit = () =>
        tx.chatEvent.create({
          data: {
            platformMessageId: vote.messageId,
            roundId,
            viewerPlatformId: vote.viewerId,
            viewerDisplayName: vote.viewerDisplayName,
            rawText: vote.rawText.slice(0, 500),
            parsedType: 'VOTE',
            receivedAt: vote.publishedAt,
          },
        })

      if (existing?.candidate.canonicalUci === target.canonicalUci) {
        await audit()
        return { result: 'UNCHANGED', canonicalUci: target.canonicalUci, san: target.san }
      }
      if (existing && !settings.allowVoteChanges) {
        return { result: 'VOTE_LOCKED', reason: 'Vote changes are turned off for this session' }
      }

      await audit()
      if (existing) {
        await tx.vote.update({ where: { id: existing.id }, data: { candidateId: target.candidateId } })
        return { result: 'CHANGED', canonicalUci: target.canonicalUci, san: target.san, previousUci: existing.candidate.canonicalUci }
      }
      await tx.vote.create({ data: { roundId, viewerId: vote.viewerId, candidateId: target.candidateId } })
      return { result: 'VOTED', canonicalUci: target.canonicalUci, san: target.san }
    })
  }
}
