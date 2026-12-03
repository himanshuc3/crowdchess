import { expect, test } from '@playwright/test'
import { control, feedLive, setUpSession, status } from './support'

test.beforeEach(async () => {
  await control.reset()
})

/** The page after signing in is wired to the real API, end to end: the list, the running session, and the way back out. */
test('signing in from the home page lands on an empty list that invites the first session', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in without Google (development)' }).click()
  await expect(page).toHaveURL(/\/sessions$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Your sessions' })).toBeVisible()
  await expect(page.getByTestId('account')).toBeVisible()
  await expect(page.getByTestId('no-session')).toContainText('Start your first game with your chat')
  await page.getByRole('link', { name: 'Start a new session' }).click()
  await expect(page).toHaveURL(/\/setup$/)
})

test('a running session shows up with its live detail, opens its dashboard, and moves to the past list once ended', async ({ page }) => {
  const sessionId = await setUpSession(page)
  await feedLive(page)
  await control.challenge('sessions-e2e-1')
  await expect(status(page)).toContainText('Your move')

  // The list shows it as running, with what the session endpoint knows about the game.
  await page.goto('/sessions')
  const live = page.getByTestId('live-session')
  await expect(live.getByRole('heading', { name: 'Chess vs chat' })).toBeVisible() // named by its stream
  await expect(live).toContainText('Your move')
  await expect(live).toContainText('You play') // the game exists now, so the side is known
  await expect(live).toContainText('Move 1')
  await expect(page.getByRole('region', { name: 'Past sessions' })).toHaveCount(0)

  // It opens the dashboard of that very session.
  await live.getByRole('link', { name: 'Open session' }).click()
  await expect(page).toHaveURL(new RegExp(`/dashboard/${sessionId}$`))
  await feedLive(page)

  // Ending it ends it on the server; the list then shows it as past and offers a new one.
  await page.getByRole('button', { name: /End session/ }).click()
  await page.getByRole('button', { name: 'End session' }).last().click()
  await expect(status(page)).toContainText('Stopped')
  await page.goto('/sessions')
  await expect(page.getByTestId('live-session')).toHaveCount(0)
  await expect(page.getByTestId('no-session')).toContainText('Start another game with your chat')
  const past = page.getByRole('region', { name: 'Past sessions' })
  await expect(past.getByRole('listitem')).toHaveCount(1)
  await expect(past.getByRole('listitem').first()).toContainText('Chess vs chat')
  await expect(past.getByRole('listitem').first()).toContainText('Stopped')
  await expect(page.getByRole('link', { name: 'Start a new session' })).toBeVisible()

  // A past session still opens its dashboard.
  await past.getByRole('link').first().click()
  await expect(page).toHaveURL(new RegExp(`/dashboard/${sessionId}$`))
  await expect(page.getByTestId('session-status')).toContainText('Stopped')
})

test('signing out leaves the sessions page and the list is not reachable until signing in again', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in without Google (development)' }).click()
  await expect(page).toHaveURL(/\/sessions$/)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()

  await page.goto('/sessions')
  await expect(page.getByText('Could not load your sessions')).toBeVisible() // the server refuses without a session
})
