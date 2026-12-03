# CrowdChess

_A live-stream audience becomes the opponent._

CrowdChess turns a livestream audience from passive viewers into an active chess opponent. A streamer connects a YouTube channel, starts a session, and plays a normal game against a dedicated CrowdChess bot account on Lichess. Viewers submit candidate moves through YouTube Live Chat. CrowdChess parses and validates those moves, runs one of three game-mode strategies, selects a move, submits it through the Lichess Bot API, and reconciles the resulting game state.

## Tech Stack

- **Backend:** Node.js + TypeScript + NestJS
- **Frontend:** React + TypeScript + Vite + Tailwind v4 with neobrutalism components (Base UI)
- **Monorepo:** Turborepo + pnpm workspaces
- **Database:** PostgreSQL + Prisma
- **Cache/Coordination:** Redis
- **Chess Rules:** chess.js
- **Board UI:** react-chessboard
- **External APIs:** Lichess Bot API, YouTube Data API v3 / Live Streaming API
- **Testing:** Vitest, Playwright, fast-check

## Getting Started

### Prerequisites

- Node.js 20+
- pnpm 12+
- Docker (for PostgreSQL and Redis)

### Installation

```bash
pnpm install
```

### Development

```bash
# Create your local env file (DATABASE_URL and REDIS_URL are required)
cp .env.example .env

# Start PostgreSQL and Redis
docker compose up -d

# Check that the database and Redis are reachable
pnpm --filter @crowdchess/api infra:check

# Run database migrations
pnpm db:migrate

# Start both frontend and backend dev servers
pnpm dev
```

- Frontend (web): http://localhost:3000
- Backend (API): http://localhost:3001

**Without Docker:** any PostgreSQL 16 on `localhost:5432` and Redis 7 on `localhost:6379` will do, as long as they match `DATABASE_URL` and `REDIS_URL` in `.env`. On Windows, where Redis has no official build, Microsoft's Redis-compatible [Garnet](https://github.com/microsoft/garnet) works for local development.

### Build

```bash
pnpm build        # type-checks every package (the workspace packages ship TypeScript source)
```

### Test

```bash
pnpm test         # unit + integration tests (needs PostgreSQL and Redis running)
pnpm e2e          # 11 browser tests in real Chrome, against the real API with mock Lichess/YouTube
```

Which test proves which acceptance criterion: [docs/ACCEPTANCE.md](./docs/ACCEPTANCE.md).

## Run the whole stack in Docker

```bash
cp .env.example .env          # then fill in JWT_SECRET and ENCRYPTION_KEY: openssl rand -hex 32
docker compose up -d --build  # postgres, redis, api, web
docker compose ps             # wait until everything is "healthy"
```

- Dashboard: http://localhost:3000 (nginx serves the app and proxies `/api` and `/ws` to the API)
- API: http://localhost:3001 (`/api/health`)

The API applies database migrations on every start. Streamers sign in with Google (**Continue with Google**,
in the header or on the page), so the Google client must be set up even for local use. With
`CROWDCHESS_ENV=production` the API refuses to start unless every production setting below is present,
and the session cookie is `Secure`, so serve it over HTTPS.
Stop with `docker compose down` (add `-v` to delete the data).

To use real Lichess and YouTube you also need the settings in [Sign-in and accounts](#sign-in-and-accounts);
see [docs/DEV_TEST_PLAN.md](./docs/DEV_TEST_PLAN.md) for how to obtain and test with them.

## Sign-in and accounts

- **Streamers sign in with Google.** One consent screen signs them in and gives read-only access to their
  YouTube channel, so the channel is connected in the same step. The user is the Google account (`sub`):
  signing in again is the same streamer, with the same sessions.
- **Streamers prove their Lichess account** in the first setup step, with Lichess OAuth (PKCE). CrowdChess
  reads the account and revokes the token at once; no Lichess token is stored. The bot accepts a
  challenge only from that account, so nobody else can take over a waiting session.

One-time setup:

1. **Google Cloud:** enable the *YouTube Data API v3*, set up the OAuth consent screen (Testing mode with test
   users is enough to start), and create a *Web application* OAuth client. Register both redirect URIs,
   exactly: `<dashboard>/oauth/google` (sign-in) and `<dashboard>/oauth/youtube` (reconnecting a channel).
   Put the client id and secret in `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`.
2. **Lichess:** nothing to register. Set `LICHESS_REDIRECT_URI=<dashboard>/oauth/lichess`. The bot itself
   needs a separate Lichess **bot** account and its `bot:play` token in `LICHESS_BOT_TOKEN`.

Known limitation: if a streamer's channel belongs to a YouTube Brand Account, Google may connect a channel
of a different identity than the account that signed in. Use **Use a different account** on the setup page
to connect the right channel.

### Production

One server (AWS Lightsail) runs the same stack plus Caddy for HTTPS and a shared-password gate:
`./infra/deploy/prod.sh up -d --build`, configured by `.env.prod` (copy `.env.prod.example`). The full
runbook, from creating the instance to backups, is [docs/DEPLOY.md](./docs/DEPLOY.md).

### Testing in Docker

The browser suite can run against the containers instead of Vite. The `e2e` profile starts the API wired to
mock Lichess and mock YouTube (own database schema and Redis database, so nothing real is touched) behind the
same nginx image:

```bash
docker compose --profile e2e up -d --build e2e-harness web-e2e
E2E_EXTERNAL=1 pnpm e2e        # Chrome on your machine, everything else in containers
docker compose --profile e2e down
```

## Environment variables

| Variable                                                             | Needed for | Notes                                                                                          |
| -------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `REDIS_URL`                                          | always     | defaults in `.env.example`; compose overrides them with the service names                      |
| `JWT_SECRET`                                                         | sign-in    | 32+ characters (`openssl rand -hex 32`); production requires it                                |
| `ENCRYPTION_KEY`                                                     | YouTube    | 32+ characters; wraps the keys protecting stored refresh tokens; production requires it        |
| `GOOGLE_SIGNIN_REDIRECT_URI`                                         | sign-in    | `<dashboard>/oauth/google`, registered on the Google client; production requires it            |
| `LICHESS_REDIRECT_URI`                                               | Lichess    | `<dashboard>/oauth/lichess`; needed to verify streamers' accounts; production requires it      |
| `LICHESS_OAUTH_CLIENT_ID`, `LICHESS_OAUTH_URL`                       | Lichess    | optional: the name shown to Lichess (default `crowdchess`), and the consent page (tests)       |
| `ALLOW_DEV_LOGIN`                                                    | scripts    | `true` enables `POST /api/auth/dev-login` for demo scripts and API tests; not in the web app; never in production |
| `TRUST_PROXY`                                                        | proxies    | how many reverse proxies are in front of the API (compose: 1), so rate limits see real clients |
| `CORS_ORIGINS`                                                       | browsers   | where the dashboard is served from (default `http://localhost:3000`); also the CSRF allow-list |
| `LICHESS_BOT_TOKEN`                                                  | playing    | token of a Lichess **bot** account with the `bot:play` scope; production requires it           |
| `LICHESS_BASE_URL`                                                   | tests      | point at a mock; default https://lichess.org                                                   |
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REDIRECT_URI` | YouTube    | Google OAuth client (also used for sign-in); redirect `<dashboard>/oauth/youtube`; production requires them |
| `YOUTUBE_API_BASE_URL`, `YOUTUBE_TOKEN_URL`                          | tests      | point at a mock                                                                                |
| `PORT`, `NODE_ENV`                                                   |            | defaults 3001 / development                                                                    |

## Demo guide (Appendix B)

1. **Continue with Google** on the home page, then **Start a new session**: verify your Lichess account, connect YouTube (already done if you signed in with Google) and pick the live stream, configure how viewers play, review, and **Create and start** (the three-step setup wizard). The match screen then tells you to challenge the bot on Lichess.
2. Challenge the CrowdChess bot account on Lichess from your own account; the bot accepts.
3. The dashboard shows the board; the audience plays Black.
4. Make a White move on Lichess.
5. A round opens with a countdown; viewers type moves in the live chat (`e5`, `Nf6`, `g8f6`, `!move Nf6`).
6. The dashboard shows each candidate with its support, and which one leads.
7. At the deadline the winner is sent to Lichess and shown once Lichess confirms it.
8. Repeat in **Battle Royale** (viewers who proposed the played move score; see the leaderboard) and **Chaos** (a random proposed move; the dashboard shows each move's odds).
9. **Stop** the session: the result, move history and participation remain.

No real accounts yet? `pnpm e2e:demo` plays this whole script in a visible browser against mocks, and
`pnpm --filter @crowdchess/web mock:backend` serves the dashboard with canned data.

Demos of individual layers (each prints what it proves):
`pnpm --filter @crowdchess/api demo:game | demo:ingestion | demo:setup | demo:battle-royale | demo:reliability | demo:security`,
`pnpm --filter @crowdchess/modes demo`.

## Reliability and security at a glance

- Lichess is authoritative. Every game event is reconciled against our records, so a reconnect, a restart or a duplicate event never produces a second move; moves go through a durable outbox, one per round.
- Lichess or YouTube trouble pauses the session (resume when it is back) rather than letting the bot play alone; a refused move is put to the audience again (up to 3 times, then the session fails for a human to look at).
- Refresh tokens are envelope-encrypted (AES-256-GCM); per-user ownership checks; Redis sliding-window rate limits for requests and chat (flood limits run before any database work); CSRF origin check; hardening headers; audit log lines for security events; chat treated as untrusted input.
- Sign-in: Google OAuth with a one-time state bound to the browser by a cookie (no login CSRF); Lichess accounts proven with OAuth PKCE; the session cookie is HttpOnly, SameSite=Lax and `Secure` in production. The WebSocket authenticates with the cookie only and refuses pages from other origins (close code 4403).
- After an API restart the YouTube chat is followed again before the game; if it cannot be, the session pauses. A move Lichess cannot receive is retried with growing waits, then the session pauses with the reason and the move is sent on resume.

## Project Structure

Architecture (HLD, LLD, reading guide): [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md). NestJS for Express developers: [docs/NESTJS_FOR_EXPRESS_DEVS.md](./docs/NESTJS_FOR_EXPRESS_DEVS.md). Dev-environment test plan: [docs/DEV_TEST_PLAN.md](./docs/DEV_TEST_PLAN.md).

See [PLAN.md](./PLAN.md) for the full implementation plan and [STEPS_KIRO.md](./STEPS_KIRO.md) for the execution log.

## Game Modes

| Mode          | Input                         | Selection                     | Viewer Reward                 |
| ------------- | ----------------------------- | ----------------------------- | ----------------------------- |
| Democracy     | Propose (same move = support) | Most viewers proposing a move | Optional participation stats  |
| Battle Royale | Propose move                  | Most-supported candidate      | Points for winning submission |
| Chaos         | Propose move                  | Random legal candidate        | Optional participation stats  |

## License

Hackathon MVP — see the design document for details.
