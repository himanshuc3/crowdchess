import { defineConfig } from '@playwright/test'

const WEB_PORT = 3300
const API_PORT = 3301
const CONTROL_PORT = 3302

/**
 * Real browser, real API, real PostgreSQL and Redis; only Lichess and YouTube/Google are mocks.
 *   - the harness (apps/api/scripts/e2e-harness.ts) runs the API and the mocks, and a control server
 *     the tests use to play the streamer on Lichess and the viewers in the chat
 *   - the web app runs under Vite, which proxies /api and /ws to the API like in development
 * Requires PostgreSQL and Redis (docker compose up -d) and Google Chrome.
 */
export default defineConfig({
  testDir: './tests',
  // One game at a time: the tests share a database schema, a bot account and a chat.
  workers: 1,
  fullyParallel: false,
  timeout: process.env.PW_SLOWMO ? 300_000 : 90_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? `http://localhost:${WEB_PORT}`,
    channel: 'chrome',
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1360, height: 900 },
    // `pnpm e2e:demo` slows every browser action so a person can follow the game.
    launchOptions: { slowMo: Number(process.env.PW_SLOWMO ?? 0) },
  },
  // E2E_EXTERNAL=1: the stack is already running (docker compose --profile e2e), so start nothing.
  webServer: process.env.E2E_EXTERNAL
    ? []
    : [
        {
          command: 'pnpm --filter @crowdchess/api e2e:harness',
          url: `http://127.0.0.1:${CONTROL_PORT}/control/health`,
          timeout: 120_000,
          reuseExistingServer: !process.env.CI,
          env: { E2E_API_PORT: String(API_PORT), E2E_CONTROL_PORT: String(CONTROL_PORT), E2E_WEB_PORT: String(WEB_PORT) },
        },
        {
          command: `pnpm --filter @crowdchess/web exec vite --port ${WEB_PORT} --strictPort --host localhost`,
          url: `http://localhost:${WEB_PORT}`,
          timeout: 120_000,
          reuseExistingServer: !process.env.CI,
          env: { VITE_API_TARGET: `http://127.0.0.1:${API_PORT}` },
        },
      ],
})
