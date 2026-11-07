import { Typography } from 'antd'

/** What viewers type in the YouTube chat. Shown to the streamer, who can read it out or pin it. */
export function HowToPlay({ mode = 'DEMOCRACY' }: { mode?: string }) {
  return (
    <div>
      <Typography.Paragraph>Viewers play from the YouTube chat, not from this page. Type a move to propose it:</Typography.Paragraph>
      <ul style={{ paddingInlineStart: 20, marginTop: 0 }}>
        <li>
          <Typography.Text code>e4</Typography.Text> or <Typography.Text code>Nf3</Typography.Text>: standard notation
        </li>
        <li>
          <Typography.Text code>e2e4</Typography.Text>: from-square and to-square
        </li>
        <li>
          <Typography.Text code>!move e4</Typography.Text>: the same, with a prefix
        </li>
      </ul>
      <Typography.Paragraph type="secondary" style={{ marginBottom: mode === 'BATTLE_ROYALE' ? 8 : 0 }}>
        If other viewers propose the same move, it gains support, and the move most viewers propose is played. Each viewer backs one move at a time; proposing a different one replaces the first.
      </Typography.Paragraph>
      {mode === 'BATTLE_ROYALE' && (
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
          Battle Royale: every viewer whose proposal is the move that gets played earns 10 points, once per round. Scores add up over the whole game.
        </Typography.Paragraph>
      )}
    </div>
  )
}
