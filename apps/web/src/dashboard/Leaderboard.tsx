import type { LeaderboardEntry } from '@crowdchess/contracts'

/** Battle Royale standings: rank, viewer and points. Viewers on equal points share a rank. */
export function Leaderboard({ entries }: { entries: LeaderboardEntry[] }) {
  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">No points yet. Viewers who propose the move that gets played earn 10 points.</p>
  }
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="text-left text-xs uppercase tracking-[0.1em] text-muted-foreground">
          <th className="w-16 pb-2 font-semibold">Rank</th>
          <th className="pb-2 font-semibold">Viewer</th>
          <th className="w-20 pb-2 text-right font-semibold">Points</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => (
          <tr key={e.viewerId} className={e.rank === 1 ? 'font-bold' : undefined}>
            <td className="py-1.5">{e.rank}</td>
            <td className="max-w-0 truncate py-1.5">{e.viewerDisplayName || 'Anonymous viewer'}</td>
            <td className="py-1.5 text-right tabular-nums">{e.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
