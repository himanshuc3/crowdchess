import { SwordsIcon } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useBotAccount } from '@/hooks/useApi'
import { cn } from '@/lib/utils'

/**
 * Shown while the session waits for the game: the streamer starts it by challenging the bot on Lichess.
 * Links straight to the challenge page for the bot, when the server can say who the bot is.
 */
export function ChallengeCard({ streamerUsername }: { streamerUsername: string | null }) {
  const bot = useBotAccount(true)
  const username = bot.data ?? null

  return (
    <Card data-testid="challenge-card" className="gap-4 border-main bg-secondary-background px-6">
      <div className="flex items-start gap-3">
        <SwordsIcon aria-hidden="true" className="mt-1 size-6 shrink-0 text-main" />
        <div className="grid gap-1">
          <h2 className="font-display text-xl font-bold">Challenge the bot to start the game</h2>
          <p className="text-sm text-muted-foreground">
            {username ? (
              <>
                On Lichess, challenge <strong className="text-foreground">{username}</strong>
              </>
            ) : (
              <>On Lichess, challenge the CrowdChess bot</>
            )}
            {streamerUsername && (
              <>
                {' '}
                from <strong className="text-foreground">{streamerUsername}</strong>
              </>
            )}
            . Choose a casual, standard game. The board appears here as soon as it accepts.
          </p>
        </div>
      </div>
      {username && (
        <a
          href={`https://lichess.org/?user=${encodeURIComponent(username)}#friend`}
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants({ size: 'lg' }), 'w-fit font-semibold')}
        >
          Challenge {username} on Lichess
        </a>
      )}
    </Card>
  )
}
