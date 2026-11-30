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

The API applies database migrations on every start. `CROWDCHESS_ENV` defaults to `development`, which
enables the development sign-in; real streamer sign-in is not built yet, so `production` would lock you out.
Stop with `docker compose down` (add `-v` to delete the data).

To use real Lichess and YouTube you also need `LICHESS_BOT_TOKEN`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`
and `YOUTUBE_REDIRECT_URI`; see [docs/DEV_TEST_PLAN.md](./docs/DEV_TEST_PLAN.md) for how to obtain and test with them.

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
| `JWT_SECRET`                                                         | sign-in    | 32+ characters (`openssl rand -hex 32`); required when `NODE_ENV=production`                   |
| `ENCRYPTION_KEY`                                                     | YouTube    | 32+ characters; the master key that wraps the per-token keys protecting stored refresh tokens  |
| `CORS_ORIGINS`                                                       | browsers   | where the dashboard is served from (default `http://localhost:3000`); also the CSRF allow-list |
| `LICHESS_BOT_TOKEN`                                                  | playing    | token of a Lichess **bot** account with the `bot:play` scope                                   |
| `LICHESS_BASE_URL`                                                   | tests      | point at a mock; default https://lichess.org                                                   |
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REDIRECT_URI` | YouTube    | Google OAuth client; redirect `http://localhost:3000/oauth/youtube`                            |
| `YOUTUBE_API_BASE_URL`, `YOUTUBE_TOKEN_URL`                          | tests      | point at a mock                                                                                |
| `PORT`, `NODE_ENV`                                                   |            | defaults 3001 / development                                                                    |

## Demo guide (Appendix B)

1. Sign in from the home page, then **Start a new session**: connect YouTube and pick the live stream, configure how viewers play, review, and **Create and start** (the three-step setup wizard). The match screen then tells you to challenge the bot on Lichess.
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
- Refresh tokens are envelope-encrypted (AES-256-GCM); per-user ownership checks; Redis sliding-window rate limits for requests and chat; CSRF origin check; hardening headers; audit log lines for security events; chat treated as untrusted input.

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
