import { expect, type Locator, type Page } from '@playwright/test'

const CONTROL = 'http://127.0.0.1:3302/control'

/** Plays the outside world: the streamer on Lichess, the viewers in the YouTube chat. */
export const control = {
  async get<T = unknown>(path: string): Promise<T> {
    const res = await fetch(`${CONTROL}${path}`)
    if (!res.ok) throw new Error(`control GET ${path} -> ${res.status}`)
    return (await res.json()) as T
  },
  async post<T = unknown>(path: string, body: unknown = {}): Promise<T> {
    const res = await fetch(`${CONTROL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error(`control POST ${path} -> ${res.status}`)
    return (await res.json()) as T
  },
  reset: () => control.post('/reset'),
  challenge: (id: string, challengerId = 'e2e_streamer') => control.post('/lichess/challenge', { id, challengerId }),
  streamerMoves: (gameId: string, uci: string) => control.post('/lichess/streamer-move', { gameId, uci }),
  finish: (gameId: string, status = 'resign', winner?: 'white' | 'black') => control.post('/lichess/finish', { gameId, status, winner }),
  /** The next `count` requests to Lichess (matching `path`, a regex source) fail with `status`. */
  lichessFails: (count: number, status = 503, path?: string) => control.post('/lichess/fail', { count, status, path }),
  lichessDrops: () => control.post('/lichess/drop'),
  youtubeFails: (count: number, status = 503, path?: string) => control.post('/youtube/fail', { count, status, path }),
  endBroadcast: () => control.post('/youtube/end-chat'),
  say: (viewer: string, text: string, id?: string) => control.post('/youtube/say', { viewer, text, id }),
  state: () => control.get<State>('/state'),
  transitions: () => control.get<Transition[]>('/transitions'),
}

export interface State {
  lichess: {
    accepted: string[]
    declined: string[]
    botMoves: string[]
    openGameStreams: number
    openEventStreams: number
    games: { id: string; status: string; winner: string | null; moves: string[] }[]
  }
  youtube: { chatPolls: number }
  redis: { roundDeadlineKeys: number }
}
export interface Transition {
  sessionId: string
  from: string
  to: string
  event: string
  reason: string | null
}

/**
 * Google's consent screen is not ours to drive, so when the app sends the browser there, answer as
 * Google would after the user approves: send it back to the app's redirect address with a real
 * one-time code (from the mock) and the `state` the app asked for.
 */
export async function approveGoogleConsent(page: Page) {
  await page.route('https://accounts.google.com/**', async (route) => {
    const url = new URL(route.request().url())
    const state = url.searchParams.get('state')!
    const redirect = url.searchParams.get('redirect_uri')!
    const { code } = await control.post<{ code: string }>('/youtube/code')
    await route.fulfill({ status: 302, headers: { location: `${redirect}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}` } })
  })
}

export interface SetupOptions {
  /** The mode's name as it reads on the form. Democracy by default. */
  mode?: 'Democracy' | 'Battle Royale' | 'Chaos'
  /** Runs on the mode step right after the mode is chosen, before the fields are filled in. */
  onModeStep?: (page: Page) => Promise<void>
  username?: string
  roundSeconds?: number
  graceSeconds?: number
}

/**
 * The streamer's side of Appendix B steps 1-2, through the real UI: sign in, connect YouTube, choose
 * the live broadcast, configure Democracy, create and start. Returns the new session's id.
 */
export async function setUpSession(page: Page, { mode = 'Democracy', onModeStep, username = 'e2e_streamer', roundSeconds = 6, graceSeconds = 1 }: SetupOptions = {}): Promise<string> {
  await approveGoogleConsent(page)
  await page.goto('/setup')

  await page.getByRole('button', { name: /sign in \(development\)/i }).click()
  await expect(page.getByTestId('account')).toBeVisible()

  // 1. connect YouTube
  await page.getByRole('button', { name: 'Connect YouTube' }).click()
  await expect(page.getByTestId('channel')).toContainText('E2E Chess Channel')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()

  // 2. choose the live broadcast (the finished one is not offered)
  await expect(page.getByText('Last week’s stream')).toHaveCount(0)
  await page.getByRole('radio', { name: 'Select Chess vs chat' }).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()

  // 3. the mode and its settings
  await page.getByRole('radio', { name: new RegExp(`^${mode}`) }).check()
  await onModeStep?.(page)
  await page.getByLabel('Your Lichess username').fill(username)
  await page.getByLabel('Round length (seconds)').fill(String(roundSeconds))
  await page.getByLabel('Extra time if nobody answers (seconds)').fill(String(graceSeconds))
  await page.getByRole('button', { name: 'Continue', exact: true }).click()

  // 4. create and start
  await page.getByRole('button', { name: 'Create and start' }).click()
  await page.waitForURL(/\/dashboard\/[0-9a-f-]{36}$/)
  return page.url().split('/').pop()!
}

// ─── what the dashboard shows ───

export const status = (page: Page) => page.getByTestId('session-status')
export const piece = (page: Page, square: string, code: string) => page.locator(`[data-square="${square}"] [data-piece="${code}"]`)
export const emptySquare = (page: Page, square: string) => page.locator(`[data-square="${square}"]:not(:has([data-piece]))`)
export const roundCard = (page: Page) => page.locator('.ant-card', { has: page.getByText('This round', { exact: true }) })
export const candidateRows = (page: Page) => roundCard(page).locator('tbody tr:not(.ant-table-measure-row)')
/** The live countdown: present only while a round is actually open and taking proposals. */
export const roundOpen = (page: Page) => expect(page.getByTestId('round-countdown')).toBeVisible()
/** The viewers-backing-it cell of a candidate row (the third column, after the number and the move). */
export const supportCell = (row: Locator) => row.getByRole('cell').nth(2)
/** The Battle Royale leaderboard rows as [rank, viewer, points]. */
export const leaderboardCard = (page: Page) => page.locator('.ant-card', { has: page.locator('.ant-card-head-title', { hasText: /^Leaderboard$/ }) })
export const leaderboardRows = (page: Page) => leaderboardCard(page).locator('tbody tr:not(.ant-table-measure-row)')
export const standings = async (page: Page) =>
  (await leaderboardRows(page).evaluateAll((rows) => rows.map((r) => Array.from(r.querySelectorAll('td')).map((c) => c.textContent ?? '')))) as string[][]
export const movesCard = (page: Page) => page.locator('.ant-card', { has: page.getByText('Moves', { exact: true }) })

/** Waits until the dashboard's live feed is connected, so events sent next are not missed. */
export const feedLive = (page: Page) => expect(page.getByTestId('connection-badge')).toHaveAttribute('data-state', 'open')

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
