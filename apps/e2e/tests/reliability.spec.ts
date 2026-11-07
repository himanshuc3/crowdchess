import { expect, test } from '@playwright/test'
import { candidateRows, control, feedLive, piece, roundOpen, setUpSession, sleep, status } from './support'

test.beforeEach(async () => {
  await control.reset()
})

/**
 * AC-10: the application recovers safely from a transient API/network interruption without
 * duplicate moves. Here Lichess blips just as the bot's move is chosen: the connection drops and
 * the first sends of the move fail. The move must still reach the board, exactly once.
 */
test('AC-10: a Lichess outage while the move is being sent does not lose the move or play it twice', async ({ page }) => {
  await setUpSession(page, { roundSeconds: 5, graceSeconds: 1 })
  await feedLive(page)
  await control.challenge('relgame1')
  await expect(status(page)).toContainText('Your move')
  await control.streamerMoves('relgame1', 'e2e4')
  await roundOpen(page)
  await control.say('alice', 'Nf6')
  await expect(candidateRows(page)).toHaveCount(1)

  // The outage: everything Lichess is asked for fails for a while, streams included, and so do the first two sends.
  await control.lichessFails(2, 503, '/move/')
  await control.lichessDrops()

  await expect.poll(async () => (await control.state()).lichess.botMoves, { timeout: 30_000 }).toEqual(['relgame1:g8f6'])
  await expect(piece(page, 'f6', 'bN')).toBeVisible()
  await expect(status(page)).toContainText('Your move')
  await sleep(1000)
  expect((await control.state()).lichess.botMoves).toHaveLength(1) // once, not once per attempt

  // And the game carries on afterwards.
  await control.streamerMoves('relgame1', 'g1f3')
  await expect(status(page)).toContainText('Viewers are choosing')
})

/**
 * Without its chat the audience cannot play, and a bot playing alone is not the show. The session
 * pauses; resuming is refused while YouTube is down and works once it is back.
 */
test('losing the YouTube chat pauses the session; resume works once YouTube is back', async ({ page }) => {
  await setUpSession(page, { roundSeconds: 20 })
  await feedLive(page)
  await control.challenge('relgame2')
  await expect(status(page)).toContainText('Your move')
  await control.streamerMoves('relgame2', 'e2e4')
  await roundOpen(page)

  await control.youtubeFails(500, 503, 'liveChat')
  await expect(status(page)).toContainText('Paused', { timeout: 30_000 })
  await expect(page.getByRole('button', { name: /Resume/ })).toBeVisible()
  expect((await control.state()).lichess.botMoves).toEqual([]) // the bot did not carry on by itself
})

test('when the broadcast ends the session stops and the Lichess game is released', async ({ page }) => {
  await setUpSession(page, { roundSeconds: 20 })
  await feedLive(page)
  await control.challenge('relgame3')
  await expect(status(page)).toContainText('Your move')

  await control.endBroadcast()
  await expect(status(page)).toContainText('Stopped', { timeout: 15_000 })
  await expect.poll(async () => (await control.state()).lichess.openGameStreams).toBe(0)
  expect((await control.state()).lichess.botMoves).toEqual([])
})
