// Task 7 demo: `pnpm --filter @crowdchess/game-core demo:manager`
// Opens a round, shows the idempotency guards, closes and selects a move, then shows a streamer
// move discarding a stale round's candidates. Demo data is removed afterwards.
import { prisma } from '@crowdchess/database'
import { applyMove } from '@crowdchess/chess'
import type { GameModeStrategy } from '@crowdchess/modes'
import { GameManager, RoundConflictError, START_FEN } from '../src/index.js'

const mostVoted: GameModeStrategy = {
  mode: 'DEMOCRACY',
  select({ candidates }) {
    const best = [...candidates].sort((a, b) => b.voteCount - a.voteCount)[0]
    return { selected: true, candidateId: best.candidateId, canonicalUci: best.canonicalUci, reason: 'most votes' }
  },
}

const manager = new GameManager(prisma)
manager.onEvent((e) => console.log(`  event   ${JSON.stringify(e)}`))

const user = await prisma.user.create({ data: { displayName: `demo-streamer-${Date.now()}` } })
try {
  const session = await prisma.session.create({
    data: { streamerUserId: user.id, mode: 'DEMOCRACY', status: 'STREAMER_TURN' },
  })
  const afterE4 = applyMove(START_FEN, 'e2e4')
  const game = await manager.createGame({ sessionId: session.id, platformGameId: 'demo', fen: afterE4 })
  console.log(`Game ${game.id}: streamer played e2e4, bot (black) to move\n`)

  console.log('1. openRound, then again (idempotent)')
  const first = await manager.openRound(game.id, { durationMs: 60_000 })
  const second = await manager.openRound(game.id)
  console.log(`  first.created=${first.created} second.created=${second.created} sameRound=${first.round.id === second.round.id}\n`)

  const add = async (uci: string, san: string, votes: number) => {
    const c = await prisma.moveCandidate.create({
      data: { roundId: first.round.id, viewerId: `viewer-${uci}`, canonicalUci: uci, san },
    })
    for (let i = 0; i < votes; i++) {
      await prisma.vote.create({ data: { roundId: first.round.id, viewerId: `${uci}-${i}`, candidateId: c.id } })
    }
  }
  await add('e7e5', 'e5', 2)
  await add('c7c5', 'c5', 5)

  console.log('2. closeRound, then selectMove')
  await manager.closeRound(first.round.id)
  console.log('  selectMove ->', JSON.stringify(await manager.selectMove(first.round.id, mostVoted)))
  console.log('  selectMove again ->', (await manager.selectMove(first.round.id, mostVoted)).outcome, '\n')

  console.log('3. Lichess reports c7c5: the round is confirmed')
  console.log('  ', JSON.stringify(await manager.syncPosition(game.id, applyMove(afterE4, 'c7c5'))), '\n')

  console.log('4. Second round, but the streamer moves while it is open')
  const afterC5 = applyMove(applyMove(afterE4, 'c7c5'), 'g1f3') // black to move again, ply 3
  await manager.syncPosition(game.id, afterC5)
  const open = await manager.openRound(game.id)
  const cand = await prisma.moveCandidate.create({
    data: { roundId: open.round.id, viewerId: 'v1', canonicalUci: 'd7d6', san: 'd6' },
  })
  await prisma.vote.create({ data: { roundId: open.round.id, viewerId: 'v1', candidateId: cand.id } })
  const afterBotAndStreamer = applyMove(applyMove(afterC5, 'b8c6'), 'd2d4')
  console.log('  syncPosition ->', JSON.stringify(await manager.syncPosition(game.id, afterBotAndStreamer)))
  const stale = await prisma.moveCandidate.findUniqueOrThrow({ where: { id: cand.id } })
  console.log(`  round status=${(await manager.getRound(open.round.id)).status}, candidate.valid=${stale.valid}, votes=${await prisma.vote.count({ where: { roundId: open.round.id } })}\n`)

  console.log('5. Reopening a finished ply is refused')
  await manager.syncPosition(game.id, afterC5)
  try {
    await manager.openRound(game.id)
  } catch (err) {
    console.log(`  ${err instanceof RoundConflictError ? 'RoundConflictError' : err}: ${(err as Error).message}`)
  }
} finally {
  await prisma.user.delete({ where: { id: user.id } })
  await prisma.$disconnect()
}
