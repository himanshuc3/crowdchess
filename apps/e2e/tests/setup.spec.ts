import { expect, test } from '@playwright/test'
import { approveGoogleConsent, control, feedLive, setUpSession, status, verifyLichess } from './support'

test.beforeEach(async () => {
  await control.reset()
})

/** The new three-step flow against the real API: what gets stored, what the match screen shows, and the paths around it. */
test('a session set up through the wizard is stored with its stream’s title and start time, and its screen says how to begin', async ({ page }) => {
  const id = await setUpSession(page, { roundSeconds: 9, graceSeconds: 2 })
  await feedLive(page)

  // The server kept what the streamer chose, including the title and when it started.
  const stored = await (await page.request.get(`/api/sessions/${id}`)).json()
  expect(stored.session.youtubeBroadcastId).toBe('live1')
  expect(stored.session.youtubeBroadcastTitle).toBe('Chess vs chat')
  expect(stored.session.startedAt).not.toBeNull()
  expect(stored.session.settings).toMatchObject({ roundDurationSeconds: 9, gracePeriodSeconds: 2, streamerLichessUsername: 'e2e_streamer' })

  // The match screen is titled by the stream, shows a running clock, and says how to start the game.
  await expect(page.getByRole('heading', { level: 1, name: 'Chess vs chat' })).toBeVisible()
  await expect(page.getByText(/Session running \d{2}:\d{2}/)).toBeVisible()
  await expect(status(page)).toContainText('Waiting for your challenge on Lichess')
  const card = page.getByTestId('challenge-card')
  await expect(card).toContainText('e2e_streamer')
  await expect(card.getByRole('link', { name: /Challenge .+ on Lichess/ })).toHaveAttribute('href', /^https:\/\/lichess\.org\/\?user=[^&#]+#friend$/)

  // Challenging the bot starts the game, and the card gives way to the board.
  await control.challenge('wizard1')
  await expect(status(page)).toContainText('Your move')
  await expect(page.getByTestId('challenge-card')).toHaveCount(0)
  await expect(page.getByRole('img', { name: /Chess board/ })).toBeVisible()
})

test('the review shows the setup back, editing keeps what was entered, and the stepper follows along', async ({ page }) => {
  await approveGoogleConsent(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in without Google (development)' }).click()
  await page.getByRole('link', { name: 'Start a new session' }).click()
  const step = () => page.getByRole('list', { name: 'Progress' }).getByRole('listitem').and(page.locator('[aria-current="step"]'))

  await expect(step()).toContainText('Connect stream')
  await verifyLichess(page, 'review_me')
  await page.getByRole('button', { name: 'Connect YouTube' }).click()
  await expect(page.getByText('Channel: E2E Chess Channel')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continue to configure' })).toBeDisabled() // nothing chosen yet
  await page.getByRole('radio', { name: 'Select Chess vs chat' }).check()
  await expect(page.getByText('Live chat is turned on')).toBeVisible()
  await page.getByRole('button', { name: 'Continue to configure' }).click()

  await expect(step()).toContainText('Configure')
  await page.getByRole('radio', { name: /^Chaos/ }).check()
  await expect(page.getByTestId('verified-lichess-account')).toHaveText('review_me')
  await page.getByLabel('Voting window').fill('15')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()

  await expect(step()).toContainText('Start')
  const summary = page.getByRole('term').filter({ hasText: /^Game mode$/ }).locator('xpath=following-sibling::dd')
  await expect(summary).toHaveText('Chaos')
  await expect(page.getByText('15 seconds (+5 s if nobody answers)')).toBeVisible()
  await expect(page.getByText('Chess vs chat').first()).toBeVisible()

  // Back to the settings: what was entered is still there.
  await page.getByRole('button', { name: 'Edit settings' }).click()
  await expect(page.getByTestId('verified-lichess-account')).toHaveText('review_me')
  await expect(page.getByRole('radio', { name: /^Chaos/ })).toBeChecked()
  await expect(page.getByLabel('Voting window')).toHaveValue('15')
  // and back to the stream, still chosen
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('radio', { name: 'Select Chess vs chat' })).toBeChecked()
})

test('a session can be started without a stream, and then has no title and no chat', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in without Google (development)' }).click()
  await page.getByRole('link', { name: 'Start a new session' }).click()
  await verifyLichess(page, 'no_stream')
  await page.getByRole('button', { name: 'Continue without a stream' }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByText('None: viewers cannot take part')).toBeVisible()
  await page.getByRole('button', { name: 'Create and start' }).click()

  await page.waitForURL(/\/dashboard\/[0-9a-f-]{36}$/)
  const id = page.url().split('/').pop()!
  const stored = await (await page.request.get(`/api/sessions/${id}`)).json()
  expect(stored.session.youtubeBroadcastId).toBeNull()
  expect(stored.session.youtubeBroadcastTitle).toBeNull()
  await expect(page.getByRole('heading', { level: 1, name: 'Live dashboard' })).toBeVisible() // no title to show
  await expect(status(page)).toContainText('Waiting for your challenge on Lichess')
})

test('the setup page asks to sign in when nobody is, and offers the way to do it', async ({ page }) => {
  await page.goto('/setup')
  await expect(page.getByRole('heading', { name: 'Sign in to start a session' })).toBeVisible()
  await page.getByRole('link', { name: 'Go to the home page' }).click()
  await expect(page).toHaveURL(/\/$/)
})

test('a session started in the wizard shows on the sessions page with its stream title and a running clock', async ({ page }) => {
  const id = await setUpSession(page)
  await page.goto('/sessions')
  const live = page.getByTestId('live-session')
  await expect(live.getByRole('heading', { name: 'Chess vs chat' })).toBeVisible()
  await expect(live).toContainText(/Session running \d{2}:\d{2}/)
  await expect(live.getByRole('link', { name: 'Open session' })).toHaveAttribute('href', `/dashboard/${id}`)
})

/** Only the Lichess account the streamer proved can start the game: a stranger's challenge is declined. */
test('the bot accepts a challenge only from the verified Lichess account', async ({ page }) => {
  await setUpSession(page)
  await feedLive(page)
  await expect(status(page)).toContainText('Waiting for your challenge on Lichess')
  await control.challenge('stranger-game', 'someone_else')
  await expect.poll(async () => (await control.state()).lichess.declined).toContain('stranger-game')
  await expect(status(page)).toContainText('Waiting for your challenge on Lichess')
  await control.challenge('verified-game') // from e2e_streamer, the account verified in setup
  await expect(status(page)).toContainText('Your move')
  expect((await control.state()).lichess.accepted).toEqual(['verified-game'])
})

test('setup does not go on until the Lichess account is verified, and says why', async ({ page }) => {
  await approveGoogleConsent(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in without Google (development)' }).click()
  await page.getByRole('link', { name: 'Start a new session' }).click()
  await page.getByRole('button', { name: 'Connect YouTube' }).click()
  await page.getByRole('radio', { name: 'Select Chess vs chat' }).check()
  await expect(page.getByRole('button', { name: 'Continue to configure' })).toBeDisabled()
  await expect(page.getByText('Verify your Lichess account to continue.')).toBeVisible()
  await page.getByRole('button', { name: 'Continue without a stream' }).click()
  await expect(page.getByRole('alert')).toContainText('Verify your Lichess account first')
})
