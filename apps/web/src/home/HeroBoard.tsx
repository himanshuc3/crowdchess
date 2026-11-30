import { Chessboard } from 'react-chessboard'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'

/** After 1.e4 e5 2.Nf3 Nc6 3.Bc4: Black to move, which is the chat's turn. */
const EXAMPLE_POSITION = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3'

const LAST_MOVE = { backgroundColor: 'var(--board-last)' }

/** A sample vote, to show what the streamer's audience does. Not live data. */
const EXAMPLE_VOTES = [
  { move: 'Nf6', share: 52, leading: true },
  { move: 'Bc5', share: 33, leading: false },
]

/** The home page's picture: a board mid-game with a vote in progress laid over its lower edge. */
export function HeroBoard() {
  return (
    <div className="relative mx-auto w-full max-w-[540px] pb-14" aria-hidden="true">
      <div className="overflow-hidden rounded-base border-(length:--border-width) border-border shadow-shadow">
        <Chessboard
          options={{
            id: 'home-board',
            position: EXAMPLE_POSITION,
            allowDragging: false,
            allowDrawingArrows: false,
            showAnimations: false,
            showNotation: false,
            darkSquareStyle: { backgroundColor: 'var(--board-dark)' },
            lightSquareStyle: { backgroundColor: 'var(--board-light)' },
            squareStyles: { c4: LAST_MOVE, f1: LAST_MOVE },
            boardStyle: { borderRadius: 0 },
          }}
        />
      </div>

      <Card size="sm" className="absolute inset-x-5 bottom-0 gap-3 bg-secondary-background">
        <div className="flex items-baseline justify-between px-(--card-spacing) text-sm">
          <span className="font-semibold text-chart-1">Chat is voting</span>
          <span className="text-muted-foreground tabular-nums">0:14 left</span>
        </div>
        <ul className="grid gap-2 px-(--card-spacing)">
          {EXAMPLE_VOTES.map((vote) => (
            <li key={vote.move} className="grid grid-cols-[3rem_1fr_3rem] items-center gap-3 text-sm">
              <span className="font-semibold">{vote.move}</span>
              <Progress
                value={vote.share}
                trackClassName="h-2 rounded-full border-0 bg-track"
                indicatorClassName={vote.leading ? 'rounded-full border-0 bg-chart-1' : 'rounded-full border-0 bg-chart-2'}
              />
              <span className="text-right text-muted-foreground tabular-nums">{vote.share}%</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
