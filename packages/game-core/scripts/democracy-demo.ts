// Task 15 demo: `pnpm --filter @crowdchess/game-core demo:democracy`
// Democracy has no separate vote: a viewer proposes a move, and other viewers proposing the same
// move add to its support. The move most viewers propose wins. This shows a round where support
// shifts as viewers switch, a tie, and a round nobody answers. Uses the real database; the demo
// data is removed at the end.
import { prisma } from '@crowdchess/database'
import { applyMove } from '@crowdchess/chess'
import { createDemocracyStrategy } from '@crowdchess/modes'
import { CandidatePipeline, ChatCommandParser, GameManager, START_FEN } from '../src/index.js'

const fen = applyMove(START_FEN, 'e2e4')
let clock = new Date()
const manager = new GameManager(prisma, undefined, () => clock)
const pipeline = new CandidatePipeline(prisma)
manager.onEvent((e) => e.type === 'round.extended' && console.log(`  event: round.extended, new deadline +${Math.round((new Date(e.closesAt).getTime() - clock.getTime()) / 1000)}s`))
let id = 0
const run = Date.now().toString(36) // message ids are unique across the database

const user = await prisma.user.create({ data: { displayName: `demo-${Date.now()}` } })
async function newRound() {
  const session = await prisma.session.create({ data: { streamerUserId: user.id, mode: 'DEMOCRACY', status: 'AUDIENCE_TURN', settingsJson: {} } })
  const game = await manager.createGame({ sessionId: session.id, platformGameId: 'demo', fen })
  clock = new Date()
  const { round } = await manager.openRound(game.id, { durationMs: 20_000, graceMs: 5_000 })
  return round
}

async function say(roundId: string, parser: ChatCommandParser, viewer: string, text: string) {
  const parsed = parser.parse({ messageId: `demo-${run}-${++id}`, viewerId: viewer, viewerDisplayName: viewer, text, publishedAt: new Date(Date.now() + 1000) }, { fen })
  let outcome = 'ignored (chat)'
  if (parsed.ok) {
    const r = await pipeline.processSubmission(parsed, roundId)
    outcome = r.result === 'ACCEPTED' ? `backs ${r.san}${r.replaced ? ` (was ${r.replaced})` : ''}` : r.result
  } else if (!parsed.ignorable) outcome = parsed.reason
  console.log(`  ${viewer.padEnd(6)} ${JSON.stringify(text).padEnd(10)} ${outcome}`)
}
async function show(roundId: string) {
  const list = await pipeline.getLegalCandidates(roundId)
  console.log(`  support: ${list.map((c) => `${c.san} ×${c.submissionCount}`).join(' | ') || '(none)'}`)
}
async function close(roundId: string, tieBreak: 'RANDOM' | 'DETERMINISTIC') {
  await manager.closeRound(roundId)
  const result = await manager.selectMove(roundId, createDemocracyStrategy({ tieBreak }))
  const round = await manager.getRound(roundId)
  const reason = (round.resultJson as { reason?: string } | null)?.reason
  console.log(`  → ${result.outcome}${'uci' in result ? ` ${result.san} (${result.uci})` : ''}${reason ? ` — ${reason}` : ''}\n`)
}

try {
  console.log('1. Support builds as viewers propose the same move, and shifts when they switch')
  let round = await newRound()
  let parser = new ChatCommandParser({ rateLimit: { maxEvents: 50, windowMs: 10_000 } })
  await say(round.id, parser, 'alice', 'e5')
  await say(round.id, parser, 'bob', 'Nf6')
  await say(round.id, parser, 'carol', 'Nf6')
  await say(round.id, parser, 'dan', 'e5')
  await say(round.id, parser, 'erin', 'lol')
  await show(round.id)
  await say(round.id, parser, 'dan', 'Nf6')
  await say(round.id, parser, 'alice', '!move Nf6')
  await show(round.id)
  await say(round.id, parser, 'carol', 'Nf6')
  await close(round.id, 'RANDOM')

  console.log('2. A tie (DETERMINISTIC: the move proposed first wins)')
  round = await newRound()
  parser = new ChatCommandParser()
  await say(round.id, parser, 'alice', 'c5')
  await say(round.id, parser, 'bob', 'd5')
  await show(round.id)
  await close(round.id, 'DETERMINISTIC')

  console.log('3. A tie (RANDOM: either leader may win; drawn here with the real random source)')
  round = await newRound()
  parser = new ChatCommandParser()
  await say(round.id, parser, 'alice', 'c5')
  await say(round.id, parser, 'bob', 'd5')
  await close(round.id, 'RANDOM')

  console.log('4. Nobody answers: extended once, then closed with no candidates')
  round = await newRound()
  clock = new Date(clock.getTime() + 20_001)
  console.log(`  at the deadline: ${(await manager.settleDeadline(round.id, 5_000)).action}`)
  clock = new Date(clock.getTime() + 5_001)
  console.log(`  after the grace period: ${(await manager.settleDeadline(round.id, 5_000)).action}`)
  const none = await manager.selectMove(round.id, createDemocracyStrategy())
  console.log(`  → ${none.outcome}: nothing to select; the session's noProposalBehavior (SKIP: bot's own move, ABORT: end) takes over\n`)
} finally {
  await prisma.chatEvent.deleteMany({ where: { platformMessageId: { startsWith: `demo-${run}-` } } })
  await prisma.user.delete({ where: { id: user.id } })
  await prisma.$disconnect()
}
