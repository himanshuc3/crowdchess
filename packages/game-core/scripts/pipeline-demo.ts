// Task 13 demo: `pnpm --filter @crowdchess/game-core demo:pipeline`
// Opens a round and pushes chat submissions through the parser and the candidate pipeline:
// legal moves, an illegal one, duplicates, over-limit spam and a late arrival. Demo data is removed.
import { prisma } from '@crowdchess/database'
import { applyMove } from '@crowdchess/chess'
import { CandidatePipeline, ChatCommandParser, GameManager, START_FEN } from '../src/index.js'

const manager = new GameManager(prisma)
const pipeline = new CandidatePipeline(prisma)
const parser = new ChatCommandParser({ rateLimit: { maxEvents: 50, windowMs: 10_000 } })
const fen = applyMove(START_FEN, 'e2e4')

const user = await prisma.user.create({ data: { displayName: `demo-${Date.now()}` } })
try {
  const session = await prisma.session.create({
    data: { streamerUserId: user.id, mode: 'DEMOCRACY', status: 'AUDIENCE_TURN', settingsJson: { maxCandidatesPerRound: 3, maxMovesPerViewer: 2 } },
  })
  const game = await manager.createGame({ sessionId: session.id, platformGameId: 'demo', fen })
  const { round } = await manager.openRound(game.id, { durationMs: 60_000 })
  console.log(`Round ${round.id.slice(0, 8)} open (ply ${round.ply}); limits: 3 different moves per round, 2 per viewer\n`)

  const chat: [id: string, viewer: string, text: string, late?: boolean][] = [
    ['m1', 'alice', 'e5'],
    ['m2', 'bob', 'e5'], // same move, second viewer
    ['m3', 'carol', 'Nf6'],
    ['m4', 'dan', 'lol nice'], // chatter
    ['m5', 'erin', 'e2e4'], // not legal for Black
    ['m1', 'alice', 'e5'], // the same message delivered twice
    ['m6', 'alice', 'e5'], // alice again, same move, new message
    ['m7', 'frank', 'c5'],
    ['m8', 'gina', 'd5'], // a 4th different move: the round is full
    ['m9', 'gina', 'c5'], // …but backing an existing move is fine
    ['m10', 'alice', 'd6'],
    ['m11', 'alice', 'b6'], // alice's 3rd different move
    ['m12', 'hank', 'a6', true], // sent before the round opened
  ]
  for (const [id, viewer, text, late] of chat) {
    const publishedAt = new Date(Date.now() + (late ? -60_000 : 1000))
    const parsed = parser.parse({ messageId: id, viewerId: viewer, viewerDisplayName: viewer, text, publishedAt }, { fen })
    const shown = `#${id.padEnd(3)} ${viewer.padEnd(6)} ${JSON.stringify(text).padEnd(12)}`
    if (!parsed.ok) {
      console.log(`${shown} parser: ${parsed.ignorable ? 'ignored (chat)' : parsed.reason}`)
      continue
    }
    const outcome = await pipeline.processSubmission(parsed, round.id)
    console.log(`${shown} ${outcome.result === 'ACCEPTED' ? `ACCEPTED ${outcome.san}${outcome.newMove ? ' (new move)' : ''}, ${outcome.moveCount} move(s) in round` : `${outcome.result}: ${outcome.reason}`}`)
  }

  console.log('\nCandidates:')
  for (const c of await pipeline.getLegalCandidates(round.id)) console.log(`  ${c.san.padEnd(4)} ${c.canonicalUci}  ${c.submissionCount} viewer(s): ${c.submitterIds.join(', ')}`)
  console.log('\nSubmitters (for Battle Royale):')
  for (const m of await pipeline.getSubmitters(round.id)) console.log(`  ${m.san.padEnd(4)} ← ${m.submitters.map((s) => s.displayName).join(', ')}`)
} finally {
  await prisma.user.delete({ where: { id: user.id } })
  await prisma.$disconnect()
}
