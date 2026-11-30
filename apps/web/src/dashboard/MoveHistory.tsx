export interface MoveHistoryProps {
  /** Moves in standard notation, White's first. */
  moves: string[]
}

interface Row {
  number: number
  white: string
  black: string | null
}

/** The game so far, one row per full move, as on a score sheet: White's moves in amber, Black's in cyan. */
export function MoveHistory({ moves }: MoveHistoryProps) {
  if (moves.length === 0) return <p className="text-sm text-muted-foreground">No moves yet.</p>

  const rows: Row[] = []
  for (let i = 0; i < moves.length; i += 2) rows.push({ number: i / 2 + 1, white: moves[i], black: moves[i + 1] ?? null })
  const last = moves.length - 1
  const move = (text: string | null, index: number, className: string) =>
    text === null ? '' : index === last ? <strong data-testid="last-move" className={className}>{text}</strong> : <span className={className}>{text}</span>

  return (
    <div className="max-h-56 overflow-y-auto">
      <table className="w-full border-collapse font-mono text-base">
        <thead className="sr-only">
          <tr>
            <th>#</th>
            <th>White</th>
            <th>Black</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.number}>
              <td className="w-12 py-1 text-muted-foreground">{r.number}.</td>
              <td className="py-1 font-bold">{move(r.white, (r.number - 1) * 2, 'text-main')}</td>
              <td className="py-1 font-bold">{move(r.black, (r.number - 1) * 2 + 1, 'text-chart-1')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
