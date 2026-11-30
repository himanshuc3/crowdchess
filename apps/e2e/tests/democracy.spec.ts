import { expect, test } from '@playwright/test'
import { candidateRows, control, emptySquare, feedLive, leaderboardCard, leaderboardRows, movesCard, piece, roundCard, roundOpen, setUpSession, sleep, standings, status, supportCell } from './support'

test.beforeEach(async () => {
  await control.reset()
})

/**
 * Appendix B of the design document, steps 1 to 7, in a real browser:
 *   1. the streamer connects YouTube and selects a live broadcast
 *   2. the streamer challenges the bot on Lichess; it accepts
 *   3. the dashboard shows the synchronised board
 *   4. the streamer makes a White move on Lichess
 *   5. CrowdChess opens a Democracy round; viewers propose moves in the chat
 *   6. the dashboard shows candidate counts and the winning move
 *   7. CrowdChess submits the move through the Lichess Bot API and waits for confirmation
 * Covers AC-01, AC-02, AC-03, AC-04, AC-05 and AC-08.
 */
test('a full Democracy game: setup, challenge, a streamer move, an audience round, the bot’s reply', async ({ page }) => {
  // AC-01: authorize YouTube and select a live broadcast with chat (through the real wizard)
  const sessionId = await setUpSession(page)
  await feedLive(page)

  // AC-02: the session waits for, then accepts, a Lichess challenge against the bot
  await expect(status(page)).toContainText('Waiting for your challenge on Lichess')
  await control.challenge('e2egame1')
  await expect(status(page)).toContainText('Your move')
  expect((await control.state()).lichess.accepted).toEqual(['e2egame1'])

  // AC-08 / step 3: the dashboard shows the game's starting position, from the streamer's side
  await expect(piece(page, 'e2', 'wP')).toBeVisible()
  await expect(piece(page, 'e8', 'bK')).toBeVisible()
  await expect(page.getByRole('img', { name: /white at the bottom/ })).toBeVisible()
  await expect(movesCard(page).getByText('No moves yet.')).toBeVisible()

  // Step 4: the streamer plays e4 on Lichess; the dashboard follows
  await control.streamerMoves('e2egame1', 'e2e4')
  await expect(piece(page, 'e4', 'wP')).toBeVisible()
  await expect(emptySquare(page, 'e2')).toBeVisible()
  await expect(movesCard(page).getByRole('cell', { name: 'e4', exact: true })).toBeVisible()
  await expect(status(page)).toContainText('Viewers are choosing')

  // Step 5: a round opens with a countdown, and viewers answer in the chat
  await roundOpen(page)
  await expect(roundCard(page).getByText('No proposals yet')).toBeVisible()
  await control.say('alice', 'e5')
  // AC-03: a legal SAN move is accepted and shown
  await expect(candidateRows(page)).toHaveCount(1)
  await expect(candidateRows(page).first()).toContainText('e5')
  await control.say('bob', 'Nf6')
  await control.say('carol', '!move Nf6') // same move, with a prefix: support grows
  await control.say('frank', 'g8f6') // the same move in UCI notation
  await control.say('dan', 'nice stream!') // chatter: ignored

  // Step 6: counts and the leading move on the dashboard (AC-05: the most-proposed move leads)
  await expect(candidateRows(page)).toHaveCount(2)
  const nf6 = candidateRows(page).filter({ hasText: 'Nf6' })
  const e5 = candidateRows(page).filter({ hasText: 'e5' })
  await expect(nf6).toContainText('Leading')
  await expect(supportCell(nf6)).toContainText('3 · 75%')
  await expect(supportCell(e5)).toContainText('1 · 25%')
  await expect(nf6.getByRole('progressbar')).toHaveAttribute('aria-label', 'Nf6: 75% of viewers')
  expect((await control.state()).lichess.botMoves).toEqual([]) // nothing is played while viewers are still choosing

  // Step 7: at the deadline the round closes and the winning move (Nf6, not the first proposed e5) is played once
  await expect(candidateRows(page).filter({ hasText: 'Chosen' })).toContainText('Nf6')
  await expect.poll(async () => (await control.state()).lichess.botMoves).toEqual(['e2egame1:g8f6'])

  // AC-08: the dashboard reflects what Lichess confirmed: position, move history, whose turn
  await expect(piece(page, 'f6', 'bN')).toBeVisible()
  await expect(emptySquare(page, 'g8')).toBeVisible()
  await expect(movesCard(page).getByRole('cell', { name: 'Nf6', exact: true })).toBeVisible()
  await expect(status(page)).toContainText('Your move')
  await sleep(500)
  expect((await control.state()).lichess.botMoves).toHaveLength(1) // executed exactly once

  // The session passed through every state of the machine, in order.
  const states = (await control.transitions()).filter((t) => t.sessionId === sessionId).map((t) => t.to)
  expect(states).toEqual([
    'CONNECTING_YOUTUBE',
    'WAITING_FOR_LICHESS_CHALLENGE',
    'GAME_READY',
    'STREAMER_TURN',
    'AUDIENCE_TURN',
    'MOVE_SUBMITTING',
    'STREAMER_TURN',
  ])

  // The game goes on: the streamer replies and a second round opens on the new position.
  await control.streamerMoves('e2egame1', 'g1f3')
  await expect(status(page)).toContainText('Viewers are choosing')
  await expect(roundCard(page).getByText('No proposals yet')).toBeVisible() // a fresh round, not the last one's list
})

/**
 * AC-04: illegal, malformed, stale and duplicate submissions are safely rejected or deduplicated.
 * The only thing a viewer can see is what the dashboard shows, so that is what is checked.
 */
test('rejects what it should: stale, chatter, malformed, illegal and duplicate submissions', async ({ page }) => {
  await setUpSession(page)
  await feedLive(page)
  await control.challenge('e2egame2')
  await expect(status(page)).toContainText('Your move')

  // Stale: a viewer answers before the streamer has moved, so there is no round to answer.
  await control.say('early', 'e5')
  await sleep(600) // long enough for the poller to have seen it

  await control.streamerMoves('e2egame2', 'e2e4')
  await roundOpen(page)
  await expect(roundCard(page).getByText('No proposals yet')).toBeVisible() // the early message did not carry over

  await control.say('v1', 'what an opening') // chatter
  await control.say('v2', '!move banana') // an attempt that is not a move
  await control.say('v3', 'e2e4') // not legal for Black
  await control.say('v4', 'Ke7') // a king move that is blocked by its own pieces
  await control.say('v5', 'O-O') // castling is not possible yet
  await control.say('v6', 'c5') // the one real proposal
  await control.say('v6', 'c5') // the same viewer proposing the same move again
  await control.say('v6', '!move c5') // …and again with a prefix
  await expect(candidateRows(page)).toHaveCount(1)
  await expect(candidateRows(page).first()).toContainText('c5')
  await sleep(800) // give anything wrongly accepted time to appear
  await expect(candidateRows(page)).toHaveCount(1)
  await expect(supportCell(candidateRows(page).first())).toContainText('1 ·') // still one backer

  // The one valid move is played, once.
  await expect.poll(async () => (await control.state()).lichess.botMoves).toEqual(['e2egame2:c7c5'])
  await expect(piece(page, 'c5', 'bP')).toBeVisible()
  await sleep(500)
  expect((await control.state()).lichess.botMoves).toHaveLength(1)

  // After the round closed, late answers go nowhere.
  await control.say('late', 'Nc6')
  await sleep(600)
  await expect(roundCard(page).getByText('Round closed')).toBeVisible()
})

/**
 * AC-09: a streamer can pause and stop a session, and the external streams and timers are cleaned up.
 */
test('pausing stops the audience round; stopping ends the game and releases every stream and timer', async ({ page }) => {
  const sessionId = await setUpSession(page, { roundSeconds: 8 })
  await feedLive(page)
  await control.challenge('e2egame3')
  await expect(status(page)).toContainText('Your move')
  await control.streamerMoves('e2egame3', 'e2e4')
  await roundOpen(page)
  await control.say('alice', 'Nf6')
  await expect(candidateRows(page)).toHaveCount(1)

  const running = await control.state()
  expect(running.lichess.openGameStreams).toBe(1) // the game is being followed
  expect(running.lichess.openEventStreams).toBe(1) // the bot is listening for challenges
  expect(running.redis.roundDeadlineKeys).toBe(1) // the round has a deadline

  // Pause: asks first, then stops reading chat.
  await page.getByRole('button', { name: /Pause/ }).click()
  await expect(page.getByText('Pause the session?')).toBeVisible()
  await page.getByRole('button', { name: 'Pause', exact: true }).last().click()
  await expect(status(page)).toContainText('Paused')
  await expect(page.getByRole('button', { name: /Resume/ })).toBeVisible()

  await sleep(400) // let a poll already in flight finish
  const frozen = (await control.state()).youtube.chatPolls
  await control.say('bob', 'e5') // arrives while paused
  await sleep(1200)
  expect((await control.state()).youtube.chatPolls).toBe(frozen) // chat is no longer being read
  await expect(candidateRows(page)).toHaveCount(1) // and the message was not taken

  // Resume: reading chat again, and the bot plays the move viewers had proposed.
  await page.getByRole('button', { name: /Resume/ }).click()
  await expect(status(page)).not.toContainText('Paused')
  await expect.poll(async () => (await control.state()).youtube.chatPolls, { timeout: 5000 }).toBeGreaterThan(frozen)
  await expect.poll(async () => (await control.state()).lichess.botMoves, { timeout: 30_000 }).toEqual(['e2egame3:g8f6'])
  await expect(status(page)).toContainText('Your move')

  // Stop: asks first (and says what it does), then ends the game on Lichess.
  await page.getByRole('button', { name: /End session/ }).click()
  await expect(page.getByText('End the session?')).toBeVisible()
  await expect(page.getByText(/ends the session and the game on Lichess/)).toBeVisible()
  await page.getByRole('button', { name: 'End session' }).last().click()
  await expect(status(page)).toContainText('Stopped')
  await expect(page.getByText('This session has ended.')).toBeVisible()
  await expect(page.getByRole('button', { name: /Pause|Resume|End session/ })).toHaveCount(0)

  // Everything external is released.
  await expect.poll(async () => (await control.state()).lichess.games[0]?.status).toMatch(/^(resign|aborted)$/)
  await expect.poll(async () => (await control.state()).lichess.openGameStreams).toBe(0)
  await sleep(400)
  const stopped = (await control.state()).youtube.chatPolls
  await sleep(1200)
  expect((await control.state()).youtube.chatPolls).toBe(stopped) // chat polling has stopped for good
  expect((await control.state()).redis.roundDeadlineKeys).toBe(0) // no round timer is left running

  const transitions = (await control.transitions()).filter((t) => t.sessionId === sessionId)
  expect(transitions.map((t) => t.to)).toContain('PAUSED')
  expect(transitions.at(-1)).toMatchObject({ to: 'ABORTED', event: 'ABORT' })
})

/** The game can also end the session: Lichess reports a result and everything is released. */
test('a game that ends on Lichess completes the session and releases its streams', async ({ page }) => {
  const sessionId = await setUpSession(page)
  await feedLive(page)
  await control.challenge('e2egame4')
  await expect(status(page)).toContainText('Your move')
  await control.streamerMoves('e2egame4', 'f2f3')
  await roundOpen(page)
  await control.say('alice', 'e5')
  await expect(candidateRows(page)).toHaveCount(1)
  await expect.poll(async () => (await control.state()).lichess.botMoves, { timeout: 30_000 }).toEqual(['e2egame4:e7e5'])
  await expect(status(page)).toContainText('Your move')
  await control.streamerMoves('e2egame4', 'g2g4')
  await roundOpen(page)
  await expect(roundCard(page).getByText('No proposals yet')).toBeVisible() // the new round, not the old list
  await control.say('alice', 'Qh4') // fool's mate
  await expect(candidateRows(page)).toHaveCount(1)
  await expect.poll(async () => (await control.state()).lichess.botMoves, { timeout: 30_000 }).toEqual(['e2egame4:e7e5', 'e2egame4:d8h4'])

  await control.finish('e2egame4', 'mate', 'black')
  await expect(status(page)).toContainText('Game over')
  await expect(page.getByText('This session has ended.')).toBeVisible()
  await expect.poll(async () => (await control.state()).lichess.openGameStreams).toBe(0)
  const last = (await control.transitions()).filter((t) => t.sessionId === sessionId).at(-1)
  expect(last).toMatchObject({ to: 'COMPLETED', event: 'GAME_ENDED' })
  await expect(movesCard(page).getByRole('cell', { name: 'Qh4#', exact: true })).toBeVisible()
})

/**
 * AC-06: Battle Royale awards points to the viewers who submitted the winning move and updates the
 * leaderboard. Two rounds, so the totals can be seen adding up and the ranks shifting.
 */
test('Battle Royale: viewers who proposed the played move score, and the leaderboard adds up over rounds', async ({ page }) => {
  await setUpSession(page, { mode: 'Battle Royale' })
  await feedLive(page)
  await expect(leaderboardCard(page)).toBeVisible()
  await expect(leaderboardCard(page).getByText(/No points yet/)).toBeVisible()
  await expect(page.getByText(/Battle Royale: every viewer/)).toBeVisible()
  await control.challenge('e2egame5')
  await expect(status(page)).toContainText('Your move')

  // Round 1: alice and bob back Nf6, carol backs e5. Nf6 is played; alice and bob score.
  await control.streamerMoves('e2egame5', 'e2e4')
  await roundOpen(page)
  await control.say('alice', 'Nf6')
  await control.say('bob', 'Nf6')
  await control.say('carol', 'e5')
  await expect(candidateRows(page)).toHaveCount(2)
  await expect.poll(async () => (await control.state()).lichess.botMoves).toEqual(['e2egame5:g8f6'])
  await expect(leaderboardRows(page)).toHaveCount(2)
  expect(await standings(page)).toEqual([['1', 'alice', '10'], ['1', 'bob', '10']]) // carol backed the losing move: no points

  // Round 2: alice and carol back Nc6, bob backs d6. Alice's total grows; carol scores for the first time.
  await expect(status(page)).toContainText('Your move')
  await control.streamerMoves('e2egame5', 'g1f3')
  await roundOpen(page)
  await expect(roundCard(page).getByText('No proposals yet')).toBeVisible()
  await control.say('alice', 'Nc6')
  await control.say('carol', 'Nc6')
  await control.say('bob', 'd6')
  await expect(candidateRows(page)).toHaveCount(2)
  await expect.poll(async () => (await control.state()).lichess.botMoves).toEqual(['e2egame5:g8f6', 'e2egame5:b8c6'])
  await expect(leaderboardRows(page)).toHaveCount(3)
  expect(await standings(page)).toEqual([['1', 'alice', '20'], ['2', 'bob', '10'], ['2', 'carol', '10']]) // tied viewers share a rank

  // The standings belong to the session, not to the page: a reload shows them again.
  await page.reload()
  await expect(leaderboardRows(page)).toHaveCount(3)
  expect(await standings(page)).toEqual([['1', 'alice', '20'], ['2', 'bob', '10'], ['2', 'carol', '10']])
})

/** Points are not paid for a move the bot chose by itself, nor for a round that is void. */
test('Battle Royale: no points when nobody proposed the played move', async ({ page }) => {
  await setUpSession(page, { mode: 'Battle Royale', roundSeconds: 5, graceSeconds: 1 })
  await feedLive(page)
  await control.challenge('e2egame6')
  await expect(status(page)).toContainText('Your move')
  await control.streamerMoves('e2egame6', 'e2e4')
  await roundOpen(page)
  await control.say('alice', 'just watching') // chatter only: nobody proposes a move
  await expect.poll(async () => (await control.state()).lichess.botMoves, { timeout: 30_000 }).toHaveLength(1) // the bot plays its own move
  await expect(status(page)).toContainText('Your move')
  await sleep(600)
  await expect(leaderboardCard(page).getByText(/No points yet/)).toBeVisible()
  expect(await leaderboardRows(page).count()).toBe(0)
})

/**
 * AC-07: Chaos selects a legal candidate using the configured random strategy and executes it once.
 * Randomness cannot be asserted exactly, so this checks what must hold whatever the draw: the played
 * move is one that viewers proposed, the rule and each move's chance are shown, spam adds nothing,
 * and the move is sent once.
 */
test('Chaos (weighted): a proposed move is picked at random, the rule and the odds are shown, and it is played once', async ({ page }) => {
  await setUpSession(page, {
    mode: 'Chaos',
    roundSeconds: 6,
    onModeStep: async (p) => {
      // Chaos is quick by default, and asks how the random pick should work instead of how to break ties.
      await expect(p.getByLabel('Voting window')).toHaveValue('12')
      await expect(p.getByText('If moves are tied')).toHaveCount(0)
      await p.getByRole('radio', { name: /Moves with more viewers behind them are likelier/ }).check()
    },
  })
  await feedLive(page)
  await control.challenge('e2egame7')
  await expect(status(page)).toContainText('Your move')
  await control.streamerMoves('e2egame7', 'e2e4')
  await roundOpen(page)

  // The rule is stated up front, and the explanation is one hover away.
  await expect(page.getByTestId('selection-rule')).toContainText('Weighted random')
  await page.getByTestId('selection-rule').hover()
  await expect(page.getByText(/no move counts for more than 3 viewers/)).toBeVisible()
  await expect(page.getByText(/Chaos: one of the proposed moves is picked at random/)).toBeVisible()

  // Three viewers propose e5, one proposes Nf6 — and one of the e5 viewers repeats it five times.
  for (const viewer of ['alice', 'bob', 'carol']) await control.say(viewer, 'e5')
  for (let i = 0; i < 5; i++) await control.say('alice', 'e5')
  await control.say('dan', 'Nf6')
  await expect(candidateRows(page)).toHaveCount(2)
  await expect(supportCell(candidateRows(page).filter({ hasText: 'e5' }))).toContainText('3 ·') // alice counted once
  await expect(page.getByText('Chance of being picked')).toBeVisible()
  await expect(candidateRows(page).filter({ hasText: 'e5' }).getByRole('progressbar')).toHaveAttribute('aria-label', 'e5: 75% chance of being picked')
  await expect(candidateRows(page).filter({ hasText: 'Nf6' }).getByRole('progressbar')).toHaveAttribute('aria-label', 'Nf6: 25% chance of being picked')
  await expect(page.getByText('Leading')).toHaveCount(0) // nobody "leads" a random pick

  // The round ends and one of the two proposed moves is played, exactly once.
  await expect.poll(async () => (await control.state()).lichess.botMoves, { timeout: 30_000 }).toHaveLength(1)
  const played = (await control.state()).lichess.botMoves[0]
  expect(['e2egame7:e7e5', 'e2egame7:g8f6']).toContain(played)
  await expect(candidateRows(page).filter({ hasText: 'Chosen' })).toHaveCount(1)
  await expect(status(page)).toContainText('Your move')
  await sleep(500)
  expect((await control.state()).lichess.botMoves).toHaveLength(1)

  // No points, no leaderboard.
  await expect(leaderboardCard(page)).toHaveCount(0)
})

test('Chaos (uniform): every different move has the same chance, however many viewers proposed it', async ({ page }) => {
  await setUpSession(page, { mode: 'Chaos', roundSeconds: 6 }) // uniform is the default
  await feedLive(page)
  await control.challenge('e2egame8')
  await expect(status(page)).toContainText('Your move')
  await control.streamerMoves('e2egame8', 'e2e4')
  await roundOpen(page)
  await expect(page.getByTestId('selection-rule')).toContainText('Uniform random')

  for (const viewer of ['a1', 'a2', 'a3', 'a4', 'a5']) await control.say(viewer, 'c5')
  await control.say('lone', 'Nc6')
  await expect(candidateRows(page)).toHaveCount(2)
  await expect(candidateRows(page).filter({ hasText: 'c5' }).getByRole('progressbar')).toHaveAttribute('aria-label', 'c5: 50% chance of being picked')
  await expect(candidateRows(page).filter({ hasText: 'Nc6' }).getByRole('progressbar')).toHaveAttribute('aria-label', 'Nc6: 50% chance of being picked')

  await expect.poll(async () => (await control.state()).lichess.botMoves, { timeout: 30_000 }).toHaveLength(1)
  expect(['e2egame8:c7c5', 'e2egame8:b8c6']).toContain((await control.state()).lichess.botMoves[0])
})
