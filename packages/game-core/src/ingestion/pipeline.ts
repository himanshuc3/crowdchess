import { getLegalMoves, plyOf } from '@crowdchess/chess'
import { SessionSettingsSchema, type SubmissionResult } from '@crowdchess/contracts'
import type { PrismaClient } from '@crowdchess/database'
import { aggregateCandidates, type AggregatedCandidate } from './candidates.js'
import { InMemoryDedupCache, type DedupCache } from './dedup-cache.js'
import type { ParsedSubmission } from './parser.js'

export type SubmissionOutcome =
  | {
      result: 'ACCEPTED'
      candidateId: string
      canonicalUci: string
      san: string
      /** True if no one had put this move forward in the round yet. */
      newMove: boolean
      /** Distinct moves now in the round. */
      moveCount: number
      /** True if proposing the move also set the viewer's vote (Democracy rounds). */
      voted: boolean
    }
  | { result: Exclude<SubmissionResult, 'ACCEPTED'>; reason: string }

export interface SubmittersOfMove {
  canonicalUci: string
  san: string
  submitters: { viewerId: string; displayName: string }[]
}

export interface CandidatePipelineOptions {
  cache?: DedupCache
  /** How long a stored message / candidate is remembered by the cache. */
  cacheTtlMs?: number
}

/** Everything that changes a round's candidates or votes takes this lock first. */
export const roundLockKey = (roundId: string) => roundId

/**
 * Turns parsed chat submissions into stored candidates for an audience round.
 *
 * For each submission it checks the round is open and current, re-validates the move against the
 * game's position, enforces the per-viewer and per-round limits, and stores a `ChatEvent` plus a
 * `MoveCandidate`. Duplicates are caught by the database's unique keys (message id; round +
 * viewer + move) and, ahead of them, by an optional cache. Submissions for one round are
 * serialised with a database advisory lock, so the limits hold under concurrency.
 */
export class CandidatePipeline {
  private readonly cache: DedupCache
  private readonly cacheTtlMs: number

  constructor(
    private readonly prisma: PrismaClient,
    options: CandidatePipelineOptions = {},
  ) {
    this.cache = options.cache ?? new InMemoryDedupCache()
    this.cacheTtlMs = options.cacheTtlMs ?? 15 * 60_000
  }

  async processSubmission(submission: ParsedSubmission, roundId: string): Promise<SubmissionOutcome> {
    const messageKey = `msg:${submission.messageId}`
    const moveKey = `cand:${roundId}:${submission.viewerId}:${submission.canonicalUci}`

    // Cheap duplicate check first. Cache trouble must never block a submission.
    if (await this.cached(messageKey)) return reject('REJECTED_DUPLICATE', 'This message was already processed')
    if (await this.cached(moveKey)) return reject('REJECTED_DUPLICATE', 'You already put this move forward')

    const outcome = await this.prisma.$transaction(async (tx) => {
      // One submission at a time per round, so the counting below is exact.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${roundLockKey(roundId)}))`

      const round = await tx.round.findUnique({
        where: { id: roundId },
        include: { game: { include: { session: { select: { settingsJson: true } } } } },
      })
      if (!round) return reject('REJECTED_ROUND_CLOSED', 'Unknown round')
      if (round.status !== 'OPEN') return reject('REJECTED_ROUND_CLOSED', 'The round is no longer open')

      const { game } = round
      if (game.status !== 'ACTIVE' || plyOf(game.currentFen) !== round.ply) {
        return reject('REJECTED_STALE', 'The position has changed since this round opened')
      }
      if (submission.publishedAt.getTime() < round.opensAt.getTime()) {
        return reject('REJECTED_STALE', 'Sent before this round opened')
      }
      if (!getLegalMoves(game.currentFen).includes(submission.canonicalUci)) {
        return reject('REJECTED_ILLEGAL', 'Not a legal move in the current position')
      }

      if (await tx.chatEvent.findUnique({ where: { platformMessageId: submission.messageId } })) {
        return reject('REJECTED_DUPLICATE', 'This message was already processed')
      }
      const sameViewerSameMove = await tx.moveCandidate.findUnique({
        where: { roundId_viewerId_canonicalUci: { roundId, viewerId: submission.viewerId, canonicalUci: submission.canonicalUci } },
      })
      if (sameViewerSameMove) {
        // Keep a record of the repeat, but nothing about the candidates changes.
        await tx.chatEvent.create({ data: chatEventData(submission, roundId) })
        return reject('REJECTED_DUPLICATE', 'You already put this move forward')
      }

      const settings = SessionSettingsSchema.parse(game.session.settingsJson ?? {})
      const mine = await tx.moveCandidate.count({ where: { roundId, viewerId: submission.viewerId, valid: true } })
      if (mine >= settings.maxMovesPerViewer) {
        return reject('REJECTED_RATE_LIMITED', `You can put forward at most ${settings.maxMovesPerViewer} different moves per round`)
      }
      const moves = await tx.moveCandidate.groupBy({ by: ['canonicalUci'], where: { roundId, valid: true } })
      const newMove = !moves.some((m) => m.canonicalUci === submission.canonicalUci)
      if (newMove && moves.length >= settings.maxCandidatesPerRound) {
        return reject('REJECTED_ROUND_FULL', 'This round already has the maximum number of different moves')
      }

      await tx.chatEvent.create({ data: chatEventData(submission, roundId) })
      const candidate = await tx.moveCandidate.create({
        data: { roundId, viewerId: submission.viewerId, canonicalUci: submission.canonicalUci, san: submission.san },
      })

      // In Democracy, proposing a move is also a vote for it. The viewer's latest proposal is their
      // vote if vote changes are allowed; otherwise only their first one counts.
      let voted = false
      if (round.mode === 'DEMOCRACY') {
        const existing = await tx.vote.findUnique({ where: { roundId_viewerId: { roundId, viewerId: submission.viewerId } } })
        if (!existing) {
          await tx.vote.create({ data: { roundId, viewerId: submission.viewerId, candidateId: candidate.id } })
          voted = true
        } else if (settings.allowVoteChanges) {
          await tx.vote.update({ where: { id: existing.id }, data: { candidateId: candidate.id } })
          voted = true
        }
      }
      return {
        result: 'ACCEPTED' as const,
        candidateId: candidate.id,
        canonicalUci: candidate.canonicalUci,
        san: candidate.san,
        newMove,
        moveCount: moves.length + (newMove ? 1 : 0),
        voted,
      }
    })

    // Remember what is now stored, after the commit, so the cache never runs ahead of the database.
    if (outcome.result === 'ACCEPTED' || (outcome.result === 'REJECTED_DUPLICATE' && outcome.reason.startsWith('You already'))) {
      await this.remember(messageKey, moveKey)
    }
    return outcome
  }

  /** The round's moves, one entry per distinct move, in the order they were first put forward. */
  async getLegalCandidates(roundId: string): Promise<AggregatedCandidate[]> {
    const rows = await this.prisma.moveCandidate.findMany({
      where: { roundId, valid: true },
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { votes: true } } },
    })
    return aggregateCandidates(rows)
  }

  /** Who put forward each move: what Battle Royale needs to award points. */
  async getSubmitters(roundId: string): Promise<SubmittersOfMove[]> {
    const rows = await this.prisma.moveCandidate.findMany({ where: { roundId, valid: true }, orderBy: { createdAt: 'asc' } })
    const events = await this.prisma.chatEvent.findMany({
      where: { roundId, parsedType: 'MOVE_SUBMISSION' },
      select: { viewerPlatformId: true, viewerDisplayName: true },
      orderBy: { receivedAt: 'desc' },
    })
    const names = new Map<string, string>()
    for (const e of events) if (!names.has(e.viewerPlatformId)) names.set(e.viewerPlatformId, e.viewerDisplayName)

    const byMove = new Map<string, SubmittersOfMove>()
    for (const row of rows) {
      const entry = byMove.get(row.canonicalUci) ?? { canonicalUci: row.canonicalUci, san: row.san, submitters: [] }
      entry.submitters.push({ viewerId: row.viewerId, displayName: names.get(row.viewerId) ?? '' })
      byMove.set(row.canonicalUci, entry)
    }
    return [...byMove.values()]
  }

  /** The moves one viewer has put forward in the round. */
  async getViewerSubmissions(roundId: string, viewerId: string): Promise<string[]> {
    const rows = await this.prisma.moveCandidate.findMany({ where: { roundId, viewerId, valid: true }, orderBy: { createdAt: 'asc' } })
    return rows.map((r) => r.canonicalUci)
  }

  private async cached(key: string): Promise<boolean> {
    try {
      return await this.cache.has(key)
    } catch {
      return false
    }
  }

  private async remember(...keys: string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.cache.add(key, this.cacheTtlMs)
      } catch {
        // The cache is an optimisation; the database already has the truth.
      }
    }
  }
}

function reject(result: Exclude<SubmissionResult, 'ACCEPTED'>, reason: string): SubmissionOutcome {
  return { result, reason }
}

function chatEventData(s: ParsedSubmission, roundId: string) {
  return {
    platformMessageId: s.messageId,
    roundId,
    viewerPlatformId: s.viewerId,
    viewerDisplayName: s.viewerDisplayName,
    rawText: s.rawText.slice(0, 500),
    parsedType: 'MOVE_SUBMISSION',
    receivedAt: s.publishedAt,
  }
}
