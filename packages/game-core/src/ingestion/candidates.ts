import type { StrategyCandidate } from '@crowdchess/modes'

/** A stored candidate row: one viewer's proposal of one move. */
export interface CandidateRow {
  id: string
  viewerId: string
  canonicalUci: string
  san: string
  createdAt: Date
}

/** One move as the audience sees it: everyone proposing it, counted together. */
export interface AggregatedCandidate extends StrategyCandidate {
  /** The viewers proposing this move, in the order they did so. */
  submitterIds: string[]
  firstSubmittedAt: Date
}

/**
 * Groups candidate rows (one per viewer per move) into one entry per move, ordered by when the
 * move was first proposed. `submissionCount` is how many viewers are proposing it: its support.
 * `candidateId` is the earliest row's id.
 */
export function aggregateCandidates(rows: readonly CandidateRow[]): AggregatedCandidate[] {
  const byMove = new Map<string, AggregatedCandidate>()
  for (const row of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const existing = byMove.get(row.canonicalUci)
    if (existing) {
      existing.submissionCount += 1
      existing.submitterIds.push(row.viewerId)
    } else {
      byMove.set(row.canonicalUci, {
        candidateId: row.id,
        canonicalUci: row.canonicalUci,
        san: row.san,
        submissionCount: 1,
        submitterIds: [row.viewerId],
        firstSubmittedAt: row.createdAt,
      })
    }
  }
  return [...byMove.values()]
}
