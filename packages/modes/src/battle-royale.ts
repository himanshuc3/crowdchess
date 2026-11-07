import type { GameModeStrategy } from './strategy.js'
import { createDemocracyStrategy, type DemocracyOptions } from './democracy.js'

/** Points for each viewer who proposed the move that was played. */
export const POINTS_PER_WIN = 10

/**
 * Battle Royale chooses the move the same way Democracy does (the move most viewers proposed, ties
 * by the session's tie-break); what sets it apart is the contest around it: viewers who proposed the
 * winning move score, and the scores persist across the session's rounds. Scoring is `scoreRound`.
 */
export function createBattleRoyaleStrategy(options: DemocracyOptions = {}): GameModeStrategy {
  return { ...createDemocracyStrategy(options), mode: 'BATTLE_ROYALE' }
}

export interface Backer {
  viewerId: string
  displayName: string
}

export interface Award {
  viewerId: string
  displayName: string
  points: number
}

/**
 * Who scores for a round: each distinct viewer currently backing the move that was played, once, for
 * `POINTS_PER_WIN`. A viewer cannot score twice in a round however many ways they proposed the move,
 * and viewers who backed another move (or abandoned this one before the round closed) score nothing.
 * Viewers whose id starts with `excludePrefix` (CrowdChess's own fallback moves) never score.
 */
export function scoreRound(backers: readonly Backer[], excludePrefix = 'bot:'): Award[] {
  const seen = new Set<string>()
  const awards: Award[] = []
  for (const b of backers) {
    if (b.viewerId.startsWith(excludePrefix) || seen.has(b.viewerId)) continue
    seen.add(b.viewerId)
    awards.push({ viewerId: b.viewerId, displayName: b.displayName, points: POINTS_PER_WIN })
  }
  return awards
}

export interface ScoreRow {
  viewerId: string
  viewerDisplayName: string
  points: number
}

export interface RankedScore extends ScoreRow {
  /** 1 for the leader; viewers on equal points share a rank and the next rank is skipped (1, 2, 2, 4). */
  rank: number
}

/** Orders scores from highest to lowest and numbers them. Equal points are ordered by name, then id, so the order is stable. */
export function rankScores(rows: readonly ScoreRow[], limit?: number): RankedScore[] {
  const sorted = [...rows].sort(
    (a, b) => b.points - a.points || a.viewerDisplayName.localeCompare(b.viewerDisplayName) || a.viewerId.localeCompare(b.viewerId),
  )
  const ranked: RankedScore[] = []
  sorted.forEach((row, i) => {
    const rank = i > 0 && row.points === sorted[i - 1].points ? ranked[i - 1].rank : i + 1
    ranked.push({ ...row, rank })
  })
  return limit === undefined ? ranked : ranked.slice(0, limit)
}
