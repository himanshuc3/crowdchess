const Code = ({ children }: { children: string }) => (
  <code className="rounded-base border border-border bg-secondary-background px-1.5 py-0.5 text-[0.85em]">{children}</code>
)

/** What viewers type in the YouTube chat. Shown to the streamer, who can read it out or pin it. */
export function HowToPlay({ mode = 'DEMOCRACY' }: { mode?: string }) {
  return (
    <div className="grid gap-3 text-sm leading-relaxed">
      <p>Viewers play from the YouTube chat, not from this page. Type a move to propose it:</p>
      <ul className="grid list-disc gap-1 pl-5">
        <li>
          <Code>e4</Code> or <Code>Nf3</Code>: standard notation
        </li>
        <li>
          <Code>e2e4</Code>: from-square and to-square
        </li>
        <li>
          <Code>!move e4</Code>: the same, with a prefix
        </li>
      </ul>
      <p className="text-muted-foreground">
        If other viewers propose the same move, it gains support, and the move most viewers propose is played. Each viewer backs one move at a time; proposing a different one replaces the first.
      </p>
      {mode === 'CHAOS' && (
        <p className="text-muted-foreground">
          Chaos: one of the proposed moves is picked at random, so every different move has a chance. Proposing the same move as others can raise its chance (in weighted mode), but a crowd can only count so much.
        </p>
      )}
      {mode === 'BATTLE_ROYALE' && (
        <p className="text-muted-foreground">
          Battle Royale: every viewer whose proposal is the move that gets played earns 10 points, once per round. Scores add up over the whole game.
        </p>
      )}
    </div>
  )
}
