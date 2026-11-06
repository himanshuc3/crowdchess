import type { StrategyCandidate } from '@crowdchess/modes'

/** A stored candidate row, as far as aggregation needs. */
export interface CandidateRow {
  id: string
  viewerId: string
  canonicalUci: string
  san: string
  submissionCount: number
  createdAt: Date
  /** Votes cast for this row, if loaded. */
  _count?: { votes: number }
}

/** One move as the audience sees it: everyone who put it forward, counted together. */
export interface AggregatedCandidate extends StrategyCandidate {
  /** The viewers who submitted this move, in the order they did so. */
  submitterIds: string[]
  firstSubmittedAt: Date
}

/**
 * Groups candidate rows (one per viewer per move) into one entry per move, ordered by when the
 * move was first put forward. `candidateId` is the earliest row's id; `submissionCount` is how
 * many viewers submitted the move; `voteCount` sums votes over all its rows.
 */
export function aggregateCandidates(rows: readonly CandidateRow[]): AggregatedCandidate[] {
  const byMove = new Map<string, AggregatedCandidate>()
  for (const row of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const existing = byMove.get(row.canonicalUci)
    if (existing) {
      existing.submissionCount += 1
      existing.voteCount += row._count?.votes ?? 0
      existing.submitterIds.push(row.viewerId)
    } else {
      byMove.set(row.canonicalUci, {
        candidateId: row.id,
        canonicalUci: row.canonicalUci,
        san: row.san,
        submissionCount: 1,
        voteCount: row._count?.votes ?? 0,
        submitterIds: [row.viewerId],
        firstSubmittedAt: row.createdAt,
      })
    }
  }
  return [...byMove.values()]
}
