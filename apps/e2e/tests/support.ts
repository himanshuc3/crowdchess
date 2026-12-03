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
export async function approveGoogleConsent(page: Page, { identity = E2E_GOOGLE_ACCOUNT }: { identity?: GoogleAccount } = {}) {
  await page.route('https://accounts.google.com/**', async (route) => {
    const url = new URL(route.request().url())
    const state = url.searchParams.get('state')!
    const redirect = url.searchParams.get('redirect_uri')!
    // A consent that asks who the user is (`openid`) is a sign-in: Google then says which account it was.
    const signIn = (url.searchParams.get('scope') ?? '').split(' ').includes('openid')
    const { code } = await control.post<{ code: string }>('/youtube/code', signIn ? { identity } : {})
    await route.fulfill({ status: 302, headers: { location: `${redirect}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}` } })
  })
}

/**
 * Lichess's consent page, answered as Lichess would after `username` approves: back to the app's
 * redirect address with a one-time code for the PKCE challenge the app sent (from the mock).
 */
export async function approveLichessConsent(page: Page, username = 'e2e_streamer') {
  await page.route('https://lichess.org/oauth**', async (route) => {
    const url = new URL(route.request().url())
    const redirect = url.searchParams.get('redirect_uri')!
    const { code } = await control.post<{ code: string }>('/lichess/oauth-code', { username, challenge: url.searchParams.get('code_challenge'), redirectUri: redirect })
    await route.fulfill({ status: 302, headers: { location: `${redirect}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(url.searchParams.get('state')!)}` } })
  })
}

/** On the setup page: prove the Lichess account, and wait until setup shows it. */
export async function verifyLichess(page: Page, username = 'e2e_streamer') {
  await approveLichessConsent(page, username)
  await page.getByRole('button', { name: 'Verify with Lichess' }).click()
  await expect(page.getByText(`Account: ${username}`)).toBeVisible()
}

export interface GoogleAccount {
  sub: string
  email?: string
  name?: string
}

/** The Google account the tests sign in with, unless a test says otherwise. */
export const E2E_GOOGLE_ACCOUNT: GoogleAccount = { sub: 'e2e-google-streamer', email: 'streamer@example.com', name: 'E2E Streamer' }

/** The page's "Continue with Google" (the header has the same button). */
export const continueWithGoogle = (page: Page) => page.getByRole('main').getByRole('button', { name: 'Continue with Google' })

/** Signs in from the home page with Google (the consent answered by the test as `identity`); lands on the sessions page. */
export async function signInWithGoogle(page: Page, identity: GoogleAccount = E2E_GOOGLE_ACCOUNT) {
  await approveGoogleConsent(page, { identity })
  await page.goto('/')
  await continueWithGoogle(page).click()
  await expect(page).toHaveURL(/\/sessions$/)
  await expect(page.getByTestId('account')).toBeVisible()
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
 * The streamer's side of Appendix B steps 1-2, through the real UI: sign in with Google (which also connects
 * YouTube), start a session, verify Lichess, choose the live stream, configure it, create and start.
 * Returns the new session's id.
 */
export async function setUpSession(page: Page, { mode = 'Democracy', onModeStep, username = 'e2e_streamer', roundSeconds = 6, graceSeconds = 1 }: SetupOptions = {}): Promise<string> {
  // Sign in with Google from the home page, then start a session from the list.
  await signInWithGoogle(page)
  await page.getByRole('link', { name: 'Start a new session' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Start a new session' })).toBeVisible()

  // 0. prove the Lichess account (only its challenge will be accepted)
  await verifyLichess(page, username)

  // 1. YouTube was connected by the sign-in consent: the channel is already there
  await expect(page.getByText('Channel: E2E Chess Channel')).toBeVisible()

  // 2. choose the live stream (the finished one is not offered)
  await expect(page.getByText('Last week’s stream')).toHaveCount(0)
  await page.getByRole('radio', { name: 'Select Chess vs chat' }).check()
  await page.getByRole('button', { name: 'Continue to configure' }).click()

  // 3. the mode and its settings
  await page.getByRole('radio', { name: new RegExp(`^${mode}`) }).check()
  await onModeStep?.(page)
  await expect(page.getByTestId('verified-lichess-account')).toHaveText(username)
  await page.getByLabel('Voting window').fill(String(roundSeconds))
  await page.getByLabel('Extra time if nobody answers').fill(String(graceSeconds))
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
export const roundCard = (page: Page) => page.getByTestId('round-panel')
export const candidateRows = (page: Page) => roundCard(page).getByRole('listitem')
/** The live countdown: present only while a round is actually open and taking proposals. */
export const roundOpen = (page: Page) => expect(page.getByTestId('round-countdown')).toBeVisible()
/** The "viewers · share" text of a candidate row, e.g. `3 · 75%`. */
export const supportCell = (row: Locator) => row.getByText(/\d+ · \d+%/)
/** The Battle Royale leaderboard rows as [rank, viewer, points]. */
export const leaderboardCard = (page: Page) => page.getByTestId('leaderboard')
export const leaderboardRows = (page: Page) => leaderboardCard(page).locator('tbody tr')
export const standings = async (page: Page) =>
  (await leaderboardRows(page).evaluateAll((rows) => rows.map((r) => Array.from(r.querySelectorAll('td')).map((c) => c.textContent ?? '')))) as string[][]
export const movesCard = (page: Page) => page.getByTestId('moves-panel')

/** Waits until the dashboard's live feed is connected, so events sent next are not missed. */
export const feedLive = (page: Page) => expect(page.getByTestId('connection-badge')).toHaveAttribute('data-state', 'open')

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
