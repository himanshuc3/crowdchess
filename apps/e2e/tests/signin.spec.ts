import { expect, test } from '@playwright/test'
import { approveGoogleConsent, control, E2E_GOOGLE_ACCOUNT, status } from './support'

test.beforeEach(async () => {
  await control.reset()
})

/**
 * Real streamer sign-in: "Continue with Google" goes through Google's consent (answered by the test
 * as Google would) and back to /oauth/google. The one consent also connects the YouTube channel, and
 * signing in again later is the same streamer, with the same sessions.
 */
test('signing in with Google connects the channel, and signing in again finds the same sessions', async ({ page }) => {
  await approveGoogleConsent(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  await expect(page).toHaveURL(/\/sessions$/)
  await expect(page.getByTestId('account')).toContainText(E2E_GOOGLE_ACCOUNT.name!)

  // The channel was connected by the same consent: setup shows it without another trip to Google.
  await page.getByRole('link', { name: 'Start a new session' }).click()
  await expect(page.getByText('Channel: E2E Chess Channel')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Connect YouTube' })).toHaveCount(0)

  // A session, so there is something to find after signing in again.
  await page.getByRole('button', { name: 'Continue without a stream' }).click()
  await page.getByLabel('Your Lichess username').fill('google_streamer')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Create and start' }).click()
  await page.waitForURL(/\/dashboard\/[0-9a-f-]{36}$/)
  const sessionId = page.url().split('/').pop()!
  await expect(status(page)).toContainText('Waiting for your challenge on Lichess')

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/sessions$/)
  await expect(page.getByTestId('account')).toContainText(E2E_GOOGLE_ACCOUNT.name!)
  await page.getByTestId('live-session').getByRole('link', { name: 'Open session' }).click()
  await expect(page).toHaveURL(new RegExp(`/dashboard/${sessionId}$`))
})

test('another Google account does not see the first one’s sessions', async ({ browser }) => {
  const first = await browser.newPage()
  await approveGoogleConsent(first)
  await first.goto('/')
  await first.getByRole('button', { name: 'Continue with Google' }).click()
  await first.getByRole('link', { name: 'Start a new session' }).click()
  await first.getByRole('button', { name: 'Continue without a stream' }).click()
  await first.getByLabel('Your Lichess username').fill('first_streamer')
  await first.getByRole('button', { name: 'Continue', exact: true }).click()
  await first.getByRole('button', { name: 'Create and start' }).click()
  await first.waitForURL(/\/dashboard\//)

  const second = await (await browser.newContext()).newPage()
  await approveGoogleConsent(second, { identity: { sub: 'e2e-google-other', name: 'Other Streamer' } })
  await second.goto('/')
  await second.getByRole('button', { name: 'Continue with Google' }).click()
  await expect(second.getByTestId('account')).toContainText('Other Streamer')
  await expect(second.getByTestId('no-session')).toBeVisible()
  await first.close()
  await second.context().close()
})

test('cancelling on Google’s page leaves you signed out, with a way back', async ({ page }) => {
  await page.route('https://accounts.google.com/**', async (route) => {
    const url = new URL(route.request().url())
    await route.fulfill({ status: 302, headers: { location: `${url.searchParams.get('redirect_uri')}?error=access_denied&state=${url.searchParams.get('state')}` } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  await expect(page.getByText('You are not signed in')).toBeVisible()
  await page.getByRole('link', { name: 'Back to the home page' }).click()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
})
