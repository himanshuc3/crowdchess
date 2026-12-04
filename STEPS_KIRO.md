# CrowdChess Execution Steps Log

This document tracks all steps taken during implementation, CLI commands executed, what was verified, and learnings.

---

## Task 1: Monorepo Scaffolding

### Steps Taken
1. Installed pnpm 12.16.1 globally via `npm install -g pnpm`
2. Updated `.gitignore` with entries for node_modules, dist, .env, Prisma generated client, turbo cache, coverage, Playwright reports
3. Created root `package.json` with Turborepo scripts (dev, build, test, lint, db:generate, db:migrate, format) and devDependencies (turbo ^2.3.3, typescript ^5.7.2, prettier ^3.4.2, @types/node ^22.10.0, tsx ^4.19.0)
4. Created `pnpm-workspace.yaml` defining workspace globs (apps/*, packages/*, packages/adapters/*)
5. Created `turbo.json` with task definitions (build, dev, test, lint, db:generate, db:migrate)
6. Created base `tsconfig.json` with strict TypeScript settings (ES2022 target, Bundler moduleResolution)
7. Created `.prettierrc` with project formatting rules (no semi, single quotes, trailing commas, 100 char width)
8. Created all package stubs (contracts, chess, game-core, modes, adapters/lichess, adapters/youtube, database, config) with package.json, tsconfig.json, and src/index.ts
9. Created `apps/web` with Vite + React + Ant Design v5 dependencies, vite.config.ts, index.html, and placeholder App.tsx/main.tsx
10. Created `apps/api` with tsx dev runner, placeholder server.ts
11. Created `.env.example` with all required environment variables documented
12. Created `PLAN.md` with the full implementation plan
13. Created `STEPS_KIRO.md` (this file)
14. Created directory structure for all packages including subdirectories (contracts/src/{api,events,models}, api/src/{routes,ws,services,plugins}, web/src/{components,pages,hooks,theme})

### CLI Commands Executed
- `npm install -g pnpm` — Installed pnpm globally (v12.16.1)
- `pnpm install` — Installed all workspace dependencies
- `pnpm build` — Verified all packages build
- `pnpm dev` — Verified both dev servers start (web on :3000, api via tsx)

### What Was Verified
- `pnpm install` completes without errors
- `pnpm build` builds all packages (even stubs with empty exports)
- `pnpm dev` starts placeholder dev servers for both apps
- Package imports resolve via TypeScript path aliases and pnpm workspace symlinks
- PLAN.md and STEPS_KIRO.md exist at project root
- .gitignore covers all necessary patterns

### Learnings
- Turborepo v2 uses "tasks" key in turbo.json (not "pipeline" which was v1)
- With moduleResolution: "Bundler", TypeScript can resolve .ts source files directly from package exports
- pnpm workspace symlinks make cross-package imports work without explicit path aliases in tsconfig
- tsx allows running TypeScript directly in dev mode without a build step for the API server
- pnpm v12 enforces build script approval for security: `onlyBuiltDependencies` in pnpm-workspace.yaml did not suppress the ERR_PNPM_IGNORED_BUILDS warning for esbuild, but the esbuild binary is functional regardless (verified with `node .../esbuild/bin/esbuild --version`). The warning is non-blocking for our use case.
- Vite 6 with React 19 and Ant Design v5 builds successfully out of the box


---

## Task 2: Shared Contracts Package

### Steps Taken
1. Added `zod` (^3.24.0) as a dependency and `vitest` (^3.0.0) as a devDependency to `packages/contracts/package.json`
2. Created `packages/contracts/src/models/enums.ts` with Zod enum schemas for all status types and modes:
   - `SessionStatusSchema` (11 states: DRAFT through FAILED)
   - `RoundStatusSchema` (7 states: PENDING through SKIPPED)
   - `GameModeSchema` (DEMOCRACY, BATTLE_ROYALE, CHAOS)
   - `GameStatusSchema`, `BotColorSchema`, `ChatEventTypeSchema`, `GameEventTypeSchema`, `SubmissionResultSchema`
3. Created `packages/contracts/src/models/index.ts` with Zod schemas and inferred TypeScript types for all 11 domain models from the design document:
   - `User`, `YoutubeConnection`, `LichessBotConnection`, `Session` (with `SessionSettings`), `Game`, `Round`, `ChatEvent`, `MoveCandidate`, `Vote`, `Score`, `GameEvent`, `MoveSubmissionResult`
4. Created `packages/contracts/src/api/index.ts` with Zod schemas and types for all 8 REST API endpoints:
   - YouTube connect/callback/broadcasts
   - Session create/start/pause/stop/get
5. Created `packages/contracts/src/events/index.ts` with discriminated union types for all 7 WebSocket events:
   - `session.updated`, `round.opened`, `round.updated`, `round.closed`, `game.state`, `move.confirmed`, `leaderboard.updated`
   - `WSEventSchema` as `z.discriminatedUnion('type', ...)` for type-safe event handling
6. Updated `packages/contracts/src/index.ts` to barrel-export all models, API types, and events
7. Created test files:
   - `packages/contracts/src/__tests__/schemas.test.ts` (27 tests: enums, models, API schemas)
   - `packages/contracts/src/__tests__/events.test.ts` (13 tests: individual events, discriminated union, exhaustive type check)
8. Fixed import error: `SessionSettingsSchema` is in `models/index.ts`, not `enums.ts` — corrected the import in `api/index.ts`
9. Updated test scripts in all other packages to `echo "no tests yet"` so `pnpm test` via turbo doesn't fail on packages without tests
10. Kept `ScaffoldVersion` type from Task 1 for backward compatibility with existing app imports

### CLI Commands Executed
- `pnpm install` — Installed zod and vitest for contracts package
- `pnpm --filter @crowdchess/contracts build` — Built contracts package (initially failed, then fixed import)
- `pnpm --filter @crowdchess/contracts test` — Ran contracts tests (40 passed)
- `pnpm build` — Full monorepo build (10/10 successful)
- `pnpm test` — Full test suite via turbo (10/10 successful, 40 tests in contracts)

### What Was Verified
- `pnpm --filter @crowdchess/contracts build` — TypeScript compiles without errors
- `pnpm --filter @crowdchess/contracts test` — 40 tests pass (27 schema + 13 events)
  - Zod schemas accept valid input (all enum values, all model fields, all API requests)
  - Zod schemas reject invalid input (invalid states, bad UUIDs, non-positive durations, unknown modes)
  - Discriminated union correctly narrows by `type` field
  - All 7 WebSocket event types are defined and parseable
  - SessionSettings defaults work (20s voting, 5s grace, RANDOM tie-break, etc.)
- `pnpm build` — Full monorepo builds (10/10), confirming both apps can import from contracts
- `pnpm test` — All 10 packages pass (contracts has real tests, others echo placeholder)

### Learnings
- When using `export * from './module.js'` in TypeScript ESM, the `.js` extension is required even though the source file is `.ts` — this is because `moduleResolution: "Bundler"` expects it for ESM output
- Zod's `z.discriminatedUnion()` is excellent for WebSocket event types — it provides both runtime validation and TypeScript narrowing in one definition
- Type inference with `z.infer<typeof Schema>` ensures TypeScript types and Zod schemas never drift
- Vitest works out of the box with TypeScript ESM imports — no special config needed for `.js` extension resolution
- `SessionSettingsSchema` is defined in `models/index.ts` (not `enums.ts`) because it's a composite object schema, not a simple enum


---

## Task 3: Database Package (Prisma)

### Steps Taken
1. Updated `packages/database/package.json` to add `prisma` (^6.0.0) as devDependency and `@prisma/client` (^6.0.0) as dependency, `vitest` (^3.0.0) as devDependency. Updated `db:generate` script to `prisma generate` and `db:migrate` to `prisma migrate dev --name init`. Updated `test` script to `vitest run`.
2. Created `packages/database/prisma/schema.prisma` with all 11 models from the design document:
   - User, YoutubeConnection, LichessBotConnection (with unique constraints per user+channel and user+bot)
   - Session (with settingsJson, mode, status, endedAt), Game (with platformGameId, currentFen, botColor)
   - Round (with unique [gameId, ply] for one round per ply), ChatEvent (unique platformMessageId for dedup)
   - MoveCandidate (unique [roundId, viewerId, canonicalUci] for dedup), Vote (unique [roundId, viewerId] for one vote per viewer)
   - Score (composite primary key [sessionId, viewerId]), GameEvent (audit log with index on gameId)
3. Configured Prisma generator output to `../src/generated` (excluded from git via .gitignore)
4. Created `packages/database/src/client.ts` — singleton PrismaClient with dev-mode global caching pattern
5. Updated `packages/database/src/index.ts` — exports prisma client instance, PrismaClient class, and all model types
6. Updated `packages/database/tsconfig.json` — excluded `src/generated/**` from TypeScript compilation
7. Updated `pnpm-workspace.yaml` — added `@prisma/client`, `@prisma/engines`, `prisma` to `onlyBuiltDependencies`
8. Started PostgreSQL 16 container via Docker for migration and testing
9. Ran `prisma generate` — generated Prisma client v6.19.3 with Node-API engine for debian-openssl-3.0.x
10. Ran `prisma migrate dev --name init` — created migration `20261104050838_init` with all tables and constraints
11. Created `packages/database/src/__tests__/database.test.ts` — 13 integration tests

### CLI Commands Executed
- `pnpm install` — Installed prisma, @prisma/client, and vitest
- `docker run -d --name crowdchess-pg -p 5432:5432 -e POSTGRES_USER=crowdchess -e POSTGRES_PASSWORD=crowdchess -e POSTGRES_DB=crowdchess postgres:16-alpine` — Started PostgreSQL container
- `packages/database/node_modules/.bin/prisma generate --schema=packages/database/prisma/schema.prisma` — Generated Prisma client
- `DATABASE_URL="postgresql://crowdchess:crowdchess@localhost:5432/crowdchess" packages/database/node_modules/.bin/prisma migrate dev --name init --schema=packages/database/prisma/schema.prisma` — Created and applied initial migration
- `DATABASE_URL="postgresql://crowdchess:crowdchess@localhost:5432/crowdchess" pnpm --filter @crowdchess/database test` — Ran database tests (13 passed)
- `pnpm build` — Full monorepo build (10/10 successful)

### What Was Verified
- Prisma schema compiles without errors (11 models, 5 unique constraints, 3 indexes)
- Migration applies cleanly to fresh PostgreSQL 16 database
- Prisma client generates to `src/generated/` and TypeScript types resolve correctly
- `pnpm --filter @crowdchess/database build` — TypeScript compiles with Prisma imports
- `pnpm --filter @crowdchess/database test` — 13 integration tests pass:
  - User CRUD (create, read, update, delete)
  - Full session → game → round chain creation
  - Unique [gameId, ply] constraint (prevents duplicate rounds)
  - MoveCandidate creation and unique [roundId, viewerId, canonicalUci] deduplication
  - Vote unique [roundId, viewerId] constraint (one vote per viewer per round)
  - Vote change via update (overwrite pattern)
  - Score composite key [sessionId, viewerId] create and update
  - ChatEvent unique platformMessageId deduplication
  - ChatEvent allows null roundId for messages outside active rounds
- `pnpm build` — Full monorepo builds (10/10), confirming database package integration

### Learnings
- pnpm v12's `onlyBuiltDependencies` in `pnpm-workspace.yaml` doesn't suppress the `ERR_PNPM_IGNORED_BUILDS` exit code for Prisma packages, but the binaries still install correctly and the CLI works
- Prisma v6.19.3 generates CommonJS client code (`Object.defineProperty(exports, ...)`) — importing from ESM works because the generated directory has its own `package.json` without `"type": "module"`, so Node.js treats the files as CommonJS and does interop automatically
- The generated client exports `PrismaClient` via `exports.PrismaClient = PrismaClient` in `index.js`, which Node.js cjs-module-lexer can detect for named ESM imports
- Prisma's `db:migrate` needs a running PostgreSQL instance — started a temporary Docker container for this task (will be formalized in Task 5's docker-compose)
- The `@@unique` constraint in Prisma maps to a SQL UNIQUE constraint, which causes `prisma.create` to throw on duplicates — used in tests with `.rejects.toThrow()`
- Prisma composite primary keys use `@@id([field1, field2])` syntax, and lookups use the compound key name like `sessionId_viewerId`


---

## Task 3 (follow-up): Fix `db:migrate`, Clean Install, and Complete Model Tests

Found while setting up the repo on a fresh Windows machine (Node 24.22.2, pnpm 12.16.1, PostgreSQL 16.15).

### Steps Taken
1. `packages/database/package.json`: `db:migrate` now runs through `dotenv -e ../../.env --`, so Prisma reads `DATABASE_URL` from the root `.env`. Added `dotenv-cli` (^8.0.0) as a devDependency. A `DATABASE_URL` already set in the shell still takes precedence.
2. `turbo.json`: `db:migrate` now has `"cache": false` and `"passThroughEnv": ["DATABASE_URL"]`. Removed its `outputs`, since migrations are source files and not build output.
3. `pnpm-workspace.yaml`: replaced the placeholder `allowBuilds` values (`set this to true or false`) with `true` for `esbuild`, `prisma`, `@prisma/client` and `@prisma/engines`.
4. `packages/database/src/__tests__/database.test.ts`: added 7 tests for the three models that had none:
   - `YoutubeConnection`: CRUD and unique `[userId, channelId]`
   - `LichessBotConnection`: CRUD, unique `[ownerUserId, botUsername]`, and cascade on user delete
   - `GameEvent`: CRUD with JSON payload, listing by game, and cascade on game delete

### CLI Commands Executed
- `pnpm install`: added `dotenv-cli` to the lockfile
- `pnpm install --frozen-lockfile` in a fresh clone: confirmed it now exits 0
- `pnpm db:migrate` with only the root `.env`: reported "Already in sync"
- `DATABASE_URL=.../crowdchess_fresh pnpm db:migrate`: created a new database and applied `20261104050838_init`
- `pnpm db:migrate` again: ran the migration instead of replaying a cached result
- `prisma migrate diff --from-url $DATABASE_URL --to-schema-datamodel prisma/schema.prisma --exit-code`: reported "No difference detected"
- `pnpm build`: 10/10 tasks succeeded
- `pnpm test`: 10/10 tasks succeeded; contracts 40 passed, database 20 passed (up from 13)

### What Was Verified
- A fresh clone installs with exit code 0, and Prisma's postinstall scripts run
- `pnpm db:migrate` works with `DATABASE_URL` from the root `.env` or from the shell, on both a fresh and an existing database
- `db:migrate` is never served from the Turbo cache
- All 11 Prisma models now have test coverage

### Learnings
- Before this fix, `pnpm db:migrate` always failed with `P1012 Environment variable not found: DATABASE_URL`. Turbo 2 runs tasks in strict env mode, so shell variables are dropped unless listed in `env` or `passThroughEnv`. Prisma also only loads a `.env` next to the schema or package, not the monorepo root.
- With `outputs` set and caching on, Turbo could replay a cached `db:migrate` result and skip applying migrations to a new database.
- `ERR_PNPM_IGNORED_BUILDS` was caused by the placeholder text in `allowBuilds`. pnpm 12 reads `allowBuilds`, and `onlyBuiltDependencies` alone does not approve builds.
- `db:migrate` still passes `--name init`, so a future schema change made through this script would also get a migration named `init`. Run `prisma migrate dev --name <name>` directly for new migrations.


---

## Task 4: Chess Rules Package

### Steps Taken
1. Added `chess.js` (^1.4.0) as a dependency, and `vitest` (^3.0.0), `fast-check` (^4.0.0) and `tsx` (^4.19.0) as devDependencies, to `packages/chess/package.json`. Set `test` to `vitest run` and added a `demo` script.
2. Created `packages/chess/src/position.ts`: `loadPosition(fen)` and `InvalidFenError`.
3. Created `packages/chess/src/moves.ts`:
   - `parseMove(input, fen): ParsedMove` throws `MoveParseError` with a `reason`
   - `validateMove(input, fen): ValidationResult` returns `{ valid: true, move }` or `{ valid: false, reason, message }`
   - `ParsedMove` holds canonical lowercase `uci`, chess.js `san`, `from`, `to`, optional `promotion`, the detected `notation` (`san` | `uci`) and the original `input`
   - Rejection reasons: `EMPTY`, `MALFORMED`, `INVALID_FEN`, `GAME_OVER`, `NO_PIECE`, `WRONG_SIDE`, `AMBIGUOUS`, `PROMOTION_REQUIRED`, `ILLEGAL`
4. Created `packages/chess/src/state.ts`: `getLegalMoves` (UCI), `whoseTurn` (`'white' | 'black'`, matching `BotColorSchema`), `isCheck`, `isCheckmate`, `isStalemate`, `isGameOver`, and `applyMove(fen, uci)` returning the next FEN.
5. `packages/chess/src/index.ts` re-exports all of the above, plus `Chess`, `validateFen` and the main chess.js types.
6. Created tests in `packages/chess/src/__tests__/`:
   - `moves.test.ts` (26 tests): SAN (pieces, pawns, captures, check/mate markers, castling, promotion and underpromotion, ambiguity, over-specified origins, en passant, bishop vs b-pawn), UCI (case, castling, promotion), and edge cases (empty square, wrong side, non-move text, invalid FEN, game over)
   - `state.test.ts` (12 tests): legal move generation, turn, check, checkmate, stalemate, `applyMove`
   - `properties.test.ts` (4 fast-check properties): SAN→UCI→SAN round-trip for every legal move in random positions; every `getLegalMoves` entry validates as itself; arbitrary strings never throw and anything accepted is legal; square-like noise is only accepted when legal
7. Created `packages/chess/scripts/demo.ts` for the Task 4 demo.

### CLI Commands Executed
- `pnpm install`: added chess.js 1.4.0, fast-check 4.10.2 and pure-rand 8.4.2 to the lockfile
- `pnpm --filter @crowdchess/chess build`: TypeScript compiles in strict mode
- `pnpm --filter @crowdchess/chess test`: 42 tests passed
- `pnpm --filter @crowdchess/chess demo`: ran the demo
- `pnpm build`: 10/10 tasks succeeded
- `pnpm test`: 10/10 tasks succeeded; contracts 40, database 20, chess 42 tests passed
- `pnpm install --frozen-lockfile`: lockfile is consistent

### What Was Verified
- Demo: in the position after 1.e4, `Nf6` and `g8f6` both resolve to `g8f6` / `Nf6`; `validateMove` accepts `Nf6` and rejects `e2e4` (`NO_PIECE`), `Nf5` (`ILLEGAL`) and `hello` (`MALFORMED`); `getLegalMoves` lists the 20 legal replies; the Fool's Mate position reports `isCheckmate: true` with 0 legal moves
- SAN→UCI→SAN round-trips for every legal move in 100 random positions of up to 60 plies

### Learnings
- Matching SAN against chess.js's verbose move list (piece, destination, optional origin file/rank, promotion) handles over-specified origins, a missing `x` and ambiguity in one place. Comparing SAN strings would not.
- A pawn SAN move without an origin file must be treated as a push: `e4` must not match `dxe4`.
- `WRONG_SIDE` for SAN is found by re-checking the move with the side to move flipped and the en passant square cleared. The re-check must not flip again, or an illegal move recurses forever.
- Promotions are rejected without a piece (`PROMOTION_REQUIRED`) rather than auto-queened, so the selected move never depends on a guess.
- `isGameOver` cannot detect threefold repetition from a FEN alone, since that needs move history. Lichess stays authoritative for results.
- In PowerShell, pnpm's stderr shows up as `NativeCommandError` text even when the command succeeds; check the exit code instead.


---

## Task 5: Docker Infrastructure

### Steps Taken
1. Created `infra/docker/docker-compose.yml` with `postgres` (postgres:16-alpine) and `redis` (redis:7-alpine, AOF enabled). Both have health checks (`pg_isready`, `redis-cli ping`), named volumes and a shared network. Ports are bound to `127.0.0.1` only. Credentials match `.env.example`.
2. Created a root `docker-compose.yml` that `include`s the infra file, so `docker compose up -d` works from the repo root. This needs Compose v2.20 or later. Removed `infra/docker/.gitkeep`.
3. Implemented `packages/config` (`src/env.ts`):
   - `EnvSchema` (Zod): `DATABASE_URL` must be `postgresql://`/`postgres://`; `REDIS_URL` must be `redis://`/`rediss://`; `PORT` is coerced and defaults to 3001; `NODE_ENV` defaults to `development`. Lichess, YouTube, `ENCRYPTION_KEY` and `JWT_SECRET` stay optional until Tasks 8, 11 and 24.
   - Empty strings count as unset, since `.env` files often contain `KEY=`.
   - `loadConfig(env = process.env)` returns typed config or throws `ConfigError`, which lists every problem as `{ variable, message }`. Messages are built so they never echo values; Zod's default enum message includes the received value.
4. Added to `apps/api`:
   - `src/infra/redis.ts`: `createRedis(url, options)` using ioredis 5 with bounded retries (`maxRetriesPerRequest: 3`, 5s connect timeout), so an outage fails fast instead of queueing forever
   - `src/infra/health.ts`: `checkPostgres` (`SELECT 1`) and `checkRedis` (`PING`), returning `{ ok, latencyMs, error? }` with no connection details in the error, ready for a `/health` route in Task 9
   - `scripts/infra-check.ts` with an `infra:check` script (loads the root `.env` via dotenv-cli) for the demo
   - Dependencies: `@crowdchess/config`, `@crowdchess/database`, `ioredis`; devDependencies: `vitest`, `dotenv-cli`
5. Tests:
   - `packages/config/src/__tests__/env.test.ts` (10 tests): defaults, `.env.example` values, URL protocols, coercion, missing and empty required variables, invalid `PORT`/`NODE_ENV`, and no values in errors
   - `apps/api/src/__tests__/infra.test.ts` (8 integration tests): PostgreSQL query and health, Redis PING, SET/GET with TTL, SET NX deduplication, pub/sub, health, and fast failure when Redis is unreachable
6. README: added `cp .env.example .env`, the `infra:check` step, and a note on running without Docker.

### Local Setup Without Docker
This machine runs Windows 11 Home. Docker Desktop needs WSL 2 there, since Hyper-V isn't available on Home, and installing WSL was declined. Task 5 was verified against equivalent services running natively instead:
- PostgreSQL 16.15 (portable binaries from `@embedded-postgres/windows-x64`)
- Garnet 2.2.4, Microsoft's Redis-protocol-compatible server, on a portable .NET 10 runtime
Both run outside the repo, on `127.0.0.1` only. **`docker compose up -d` itself has not been run yet.** The compose files were checked against the official Compose specification JSON schema instead. Whoever has Docker should run `docker compose up -d` and `docker compose ps` once to confirm both services report healthy.

### CLI Commands Executed
- `pnpm install`: added ioredis 5.11.1 and the workspace links
- `pnpm build`: 10/10 tasks succeeded
- `pnpm test`: 10/10 tasks succeeded; contracts 40, database 20, chess 42, config 10, api 8 (120 total)
- `pnpm --filter @crowdchess/api infra:check`: demo succeeded (see below)
- `DATABASE_URL=mysql://... pnpm --filter @crowdchess/api infra:check`: exited 1 with `DATABASE_URL must be a URL starting with postgresql:// or postgres://`, and the password was not printed
- Compose files validated with ajv against `compose-spec.json` (draft 2020-12): both `VALID`

### What Was Verified
- Demo: config loaded; PostgreSQL 16.15 answered `SELECT version()`; a user record was created, read back (match) and deleted; Redis `PING` → `PONG`, `SET` → `OK`, `GET` → `hello`
- Env validation rejects missing, empty and malformed required variables, reporting all at once without values
- Backend connects to PostgreSQL and executes a query; connects to Redis and does SET/GET, NX and pub/sub
- Not verified: `docker compose up -d` with real containers and health checks (needs Docker)

### Learnings
- Docker Desktop on Windows Home needs WSL 2, because the Hyper-V backend is only on Pro/Enterprise. GitHub Actions runners have Docker, so a CI job can verify the compose files without anything installed locally.
- Integration tests in different packages run in parallel under Turbo, and the database tests wipe every table before each test. Other packages' integration tests should not depend on rows persisting; the infra test only runs read queries, and the create/read/delete check is in the demo script.
- Redis keys in tests use a unique per-run prefix and are deleted afterwards, so a shared local Redis isn't polluted.
- Garnet is Redis-compatible for the commands used here (PING, SET with EX/NX, GET, TTL, KEYS, DEL, PUBLISH/SUBSCRIBE). Later tasks that rely on less common commands (e.g. Lua scripts) should also be tested against real Redis 7.


---

## Task 6: Session State Machine

### Steps Taken
1. Created `packages/game-core/src/session/machine.ts`, a pure state machine with no I/O:
   - `SessionEvent` discriminated union: `START`, `YOUTUBE_CONNECTED`, `CHALLENGE_ACCEPTED`, `GAME_STARTED`, `STREAMER_MOVED`, `MOVE_SELECTED`, `MOVE_CONFIRMED`, `MOVE_REJECTED`, `GAME_ENDED`, `PAUSE`, `RESUME { turn? }`, `ABORT`, `FAIL`
   - `SessionState = { status, pausedFrom }`, where `pausedFrom` records where a paused session returns to
   - `transition(state, event)` returns the next state or throws `InvalidTransitionError`; `canTransition` is the guard; `checkTransition` returns `{ ok, next | reason }` without throwing
   - Groups: `SETUP_STATUSES`, `IN_GAME_STATUSES`, `TERMINAL_STATUSES`
2. Prisma schema: added `Session.pausedFrom` and a new `SessionTransition` model (`id` autoincrement, `sessionId`, `fromStatus`, `toStatus`, `event`, `reason`, `createdAt`; cascade delete; index on `[sessionId, id]`). Migration: `20261106171250_session_transitions`.
3. Created `packages/game-core/src/session/service.ts` with `SessionStateService`:
   - `create()` makes a DRAFT session; `getState()`, `history()` (oldest first)
   - `apply(sessionId, event, reason?)` validates with the machine, then in one database transaction does a guarded `updateMany` (`WHERE id AND status AND pausedFrom` match what was read) and inserts the `SessionTransition` row. If the guard matches 0 rows it throws `ConcurrentTransitionError`. Terminal states set `endedAt`.
   - `onTransition(listener)` returns an unsubscribe function. Listeners run only after commit, and a throwing listener can't undo a committed transition.
   - `toSessionUpdatedEvent(record)` produces the contracts `session.updated` WebSocket event
4. Tests (`packages/game-core/src/__tests__/`):
   - `machine.test.ts` (143 tests): every non-paused status × every event checked against an explicit table of allowed transitions; full happy path including `MOVE_REJECTED`; pause/resume; terminal states; error contents; the `pausedFrom` invariant
   - `service.test.ts` (10 integration tests): persisted history with reasons and timestamps; invalid transition writes and emits nothing; `pausedFrom` round-trip; `endedAt`; not-found; cascade; listener order, unsubscribe and fault isolation; contracts schema check; a real race (exactly one winner); the stale-read guard (forced with a proxied Prisma client)
   - Integration tests use their own PostgreSQL schema, `game_core_test`. `vitest.global-setup.ts` drops it and runs `prisma migrate deploy` through Node, so no shell or pnpm is needed and it works on any OS.
5. `scripts/demo.ts` (`pnpm --filter @crowdchess/game-core demo`) for the Task 6 demo.
6. Exported the `SessionTransition` type from `@crowdchess/database`.
7. Fixed a Task 4 test issue: the chess property tests now have a 30s timeout (see Learnings).

### Deviations From the Plan's Diagram (intentional)
- **`GAME_ENDED` is accepted from `GAME_READY`, every in-game state, and `PAUSED` with a game in progress**, not only from `STREAMER_TURN`. Lichess is authoritative, and a game can end by resignation, timeout, draw or abort on either side's turn or while CrowdChess is paused.
- **`RESUME` of an in-progress game requires `turn`** (`STREAMER` or `AUDIENCE`) from the game stream instead of always going to `STREAMER_TURN`. The design doc (6.2) says the game stream decides whose turn it is. Resuming a session paused during setup returns to the setup step it was paused at.
- **Added `MOVE_REJECTED`** (`MOVE_SUBMITTING → AUDIENCE_TURN`) for design doc section 14: "Lichess returns illegal move: … reopen a safe round only if it is still the bot's turn."
- `DRAFT` cannot be paused, since nothing has started. Any non-terminal state can `ABORT` or `FAIL`.

### CLI Commands Executed
- `prisma migrate dev --name session_transitions` hung non-interactively after creating its shadow database, so it was stopped and replaced with:
  - `prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/20261106171250_session_transitions/migration.sql`
  - `prisma migrate deploy` applied it
  - `prisma migrate diff ... --exit-code` reported "No difference detected"
  - `prisma generate`
- `pnpm build`: 10/10 tasks succeeded
- `pnpm exec turbo test --force`, twice: 10/10 tasks succeeded both times; config 10, contracts 40, api 8, database 20, game-core 153, chess 42 (273 total)
- `pnpm --filter @crowdchess/game-core demo`: succeeded

### What Was Verified
- Demo: a DEMOCRACY session was created in DRAFT and walked through START → YOUTUBE_CONNECTED → CHALLENGE_ACCEPTED → GAME_STARTED to STREAMER_TURN, with a `session.updated` event per step. The 4 `SessionTransition` rows were printed with timestamps and reasons, and the session row shows STREAMER_TURN. `MOVE_CONFIRMED` in STREAMER_TURN was rejected ("only valid in MOVE_SUBMITTING") and the status stayed STREAMER_TURN. The demo data was removed afterwards.
- All valid transitions, all rejected transitions and terminal states are unit tested; persistence is integration tested against PostgreSQL

### Learnings
- `prisma migrate dev` can block on a prompt when stdin is not a terminal, even with `--name`. For new migrations in scripted or agent environments, use `migrate diff --script` into a new migration folder, then `migrate deploy`.
- Guarding the update on the status that was read (`updateMany … WHERE status = ?` and checking `count === 1`) is a simple optimistic lock: two workers can't both apply a transition from the same state.
- An autoincrement `id` on the audit table gives reliable ordering. Several transitions can share a millisecond `createdAt`.
- Integration tests in different packages share one PostgreSQL. Giving each package its own schema (`?schema=...` in the URL, reset in a Vitest global setup) stops one package's cleanup from deleting another's data mid-test.
- The Task 4 SAN→UCI→SAN property test took about 4s alone but 10–12s when Turbo ran all packages in parallel, hitting Vitest's 5s default timeout. It was a timeout, not a wrong result. Property tests that exhaustively check positions need an explicit timeout.

---

## Checkpoint: Task 1–6 Verification and Plan Change (Fastify → NestJS)

### Steps Taken
- Re-verified Tasks 1–6 from a clean `turbo --force` build and test run after resuming.
- Updated `PLAN.md` and `README.md` to use NestJS (Express adapter, `@nestjs/websockets` + `@nestjs/platform-ws`) instead of Fastify. Changed the requirements, architecture diagram, repo layout, Task 9 and the Task 24 wording (guards instead of middleware).

### CLI Commands Executed
- `docker start crowdchess-pg` and `docker compose up -d redis`: infrastructure had been stopped.
- `pnpm --filter @crowdchess/database db:generate`: the Prisma client was stale and missing `SessionTransition` (build error TS2305).
- `DATABASE_URL=... npx prisma migrate deploy` (in `packages/database`): the dev DB lacked the Task 6 migration (`Session.pausedFrom does not exist`).
- `pnpm turbo run build test --force`

### What Was Verified
- All builds pass. Tests pass: config 10, contracts 40, database 20, chess 42, game-core 153, api 8.

### Learnings
- `turbo build` does not depend on `db:generate`, so a fresh clone or a pulled schema change fails the build until the Prisma client is regenerated. Consider `"build": {"dependsOn": ["^build", "db:generate"]}`.
- Tests need Postgres and Redis running. Failures were `Can't reach database server` and ioredis `AggregateError`, not code bugs.
- NestJS DI needs `emitDecoratorMetadata`, which esbuild-based `tsx` and Vitest don't emit; Task 9 now calls for SWC.
- The `fastify-best-practise` skill in `.agents/skills` no longer applies to the backend.

---

## Task 7: Game Manager (Turn Orchestration)

### Steps Taken
1. `packages/modes/src/strategy.ts`: `GameModeStrategy` (`mode`, `select(context)`), `SelectionContext` (round id, FEN, ply, candidates) and `StrategyCandidate` (uci, san, `submissionCount`, `voteCount`). `modes` now depends on `contracts`.
2. `packages/chess/src/state.ts`: added `plyOf(fen)` (half-move count) with tests.
3. `packages/game-core/src/game/timer.ts`: `RoundTimer` port (`start(roundId, closesAt, onExpire)`, `cancel`) and `InMemoryRoundTimer`. The Redis-backed timer is wired in with the API (Tasks 9 and 10).
4. `packages/game-core/src/game/manager.ts`: `GameManager`:
   - `createGame`, `getGame`, `getRound`, `getActiveRound`
   - `openRound(gameId)`: needs an ACTIVE game and the bot's turn. It creates an OPEN round for the current ply, starts the timer and emits `round.opened`.
   - `closeRound(roundId)`: OPEN→CLOSED, cancels the timer, emits `round.closed`.
   - `selectMove(roundId, strategy)`: CLOSED→SUBMITTING. Re-validates against the game's current position first (stale check, legal-move filter, validates the strategy's answer), or ends the round EXPIRED/SKIPPED.
   - `confirmRound`, `skipRound`
   - `syncPosition(gameId, fen)`: stores the new FEN, then reconciles the active round. A round still collecting whose ply changed is SKIPPED. A SUBMITTING round whose move now appears is CONFIRMED, otherwise SKIPPED.
   - `onEvent(listener)` emits contract-valid `round.opened` / `round.closed` events.
5. Exported `Prisma` from `@crowdchess/database`.
6. Tests: `packages/game-core/src/__tests__/manager.test.ts` (25 tests, real PostgreSQL in the `game_core_test` schema, manual timer).
7. Demo: `pnpm --filter @crowdchess/game-core demo:manager`.

### Design Decisions
- **Idempotency:** every status change is a guarded `updateMany WHERE status = <expected>`. A second `openRound` for the same OPEN round returns it (`created: false`). A second `closeRound` or `selectMove` returns the existing result without side effects or duplicate events. `Round @@unique([gameId, ply])` backs this up in the database.
- **One active round per game:** enforced in code (`getActiveRound`) and by the `(gameId, ply)` unique constraint. Five concurrent `openRound` calls produce exactly one round.
- **Stale candidates are invalidated, not deleted** (`valid=false`, votes removed). This keeps the audit trail and makes it impossible to select them.
- **`fenBefore` is stored in `Round.resultJson` at selection time.** That lets `syncPosition` check that the bot's move really produced the new position, with no schema change.
- **Plan said "mock Prisma and Redis".** The real PostgreSQL is already part of the test setup, so the tests use it. Redis sits behind the `RoundTimer` port and is faked, so game-core has no Redis dependency.

### CLI Commands Executed
- `pnpm install` (new workspace deps: game-core → chess, modes; modes → contracts)
- `pnpm --filter @crowdchess/game-core exec vitest run`
- `cp .env.example .env` (the demo script loads `../../.env`; the file is git-ignored)
- `pnpm --filter @crowdchess/game-core demo:manager`
- `pnpm turbo run build test`

### What Was Verified
- 25 manager tests pass: open/close/select lifecycle, idempotency on all three, concurrent opens, wrong turn and inactive game refused, stale position detection, illegal candidates filtered, a rogue strategy answer rejected, streamer-move discarding, bot-move confirmation.
- Full `turbo build test` passes (game-core 178 tests, chess 44).
- Demo output: a second `openRound` returned the same round, `selectMove` twice gave SELECTED then ALREADY_SELECTED, a round was CONFIRMED when the position showed the bot's move, and a streamer move SKIPPED a round with `candidate.valid=false` and 0 votes.

### Learnings
- Because `(gameId, ply)` is unique, a rejected move (`MOVE_REJECTED` reopening the audience round at the same ply) cannot create a second round. Task 10 must resolve a rejection by reusing or reopening the SUBMITTING round, or a later task relaxes the constraint.
- Round-closed events fire at every end state (CLOSED, SUBMITTING, EXPIRED, SKIPPED, CONFIRMED) because the contract's `status` field already carries the state.
- `chess.js` leaves the en-passant square out of the FEN unless a capture is possible, so position comparison uses only placement, side to move and castling.

---

## Task 8: Lichess Adapter

### Steps Taken
All in `packages/adapters/lichess/src/`:
1. `errors.ts`: typed errors: `LichessAuthError` (401/403), `LichessNotFoundError` (404), `LichessRateLimitError` (429, with `retryAfterMs`), `LichessRequestError` (other 4xx), `LichessServerError` (5xx), `LichessNetworkError`, `NdjsonParseError`; `isFatal()` for errors a retry cannot fix.
2. `ndjson.ts`: `parseNdjson(stream)`, an async generator. It uses a streaming `TextDecoder`, handles lines split across chunks and multi-byte characters split across chunks, skips blank keep-alive lines, accepts CRLF, and parses a final unterminated line.
3. `events.ts`: Zod schemas for the raw Lichess JSON and normalizers to platform-neutral `IncomingEvent` (`challenge`, `challengeCanceled`, `challengeDeclined`, `gameStart`, `gameFinish`) and `GameStreamEvent` (`gameFull`, `gameState`, `chatLine`, `opponentGone`). Unknown event types are ignored. Raw JSON never leaves the package.
4. `backoff.ts`: `backoffDelay()` (exponential, capped, jittered) and an abort-aware `realSleep`.
5. `client.ts`: `LichessClient`: Bearer auth, `getAccount`, `acceptChallenge`, `declineChallenge`, `submitMove`, `resign`, `abort`, `openEventStream`, `openGameStream`. Plain requests retry 429 (honouring `Retry-After`, otherwise one minute), 5xx and network errors, up to `maxRetries`. 400/401/403/404 are never retried. Streams are opened without retries.
6. `adapter.ts`: `GameAdapter` interface and `LichessGameAdapter` wrapper. `streamIncomingEvents()` and `streamGame(gameId)` are async generators that reconnect with backoff when the connection drops or ends. The failure count resets whenever an event arrives, and they give up after `maxReconnects` consecutive failures. A game stream ends after the game's final state. Auth and not-found errors are thrown immediately. Each reconnect on a game stream starts with a new `gameFull`, so consumers resynchronise.
7. `testing/mock-lichess.ts` (exported as `@crowdchess/adapters-lichess/testing`): `MockLichess`, an in-process HTTP server that speaks the same NDJSON streams. It replays pending challenges and ongoing games on connect, enforces whose turn it is, and supports `failNext(n, status)` and `dropStreams()`. Task 10 reuses it.
8. Tests (53): NDJSON parsing (9), event normalization and backoff (15), client with mocked `fetch` (16), adapter against the mock server (13). `scripts/demo.ts`: `pnpm --filter @crowdchess/adapters-lichess demo`.

### CLI Commands Executed
- `pnpm install` (adds `zod`, `vitest`, `tsx`, `@types/node` to the package)
- `pnpm exec vitest run` in the package
- `pnpm tsc --noEmit -p .` (clean)
- `pnpm --filter @crowdchess/adapters-lichess demo`
- `pnpm turbo run build test`

### What Was Verified
- All 53 adapter tests pass: 401/403/404/429/5xx/network handling, Retry-After, exhausted retries, reconnect after a dropped connection, a `gameFull` after reconnect that contains the moves missed while offline, give-up after `maxReconnects`, no reconnect on 404 or a bad token, abort handling.
- Full `turbo build test` passes.
- Demo (against the mock): connected to the event stream, received a challenge, accepted it, received `gameStart`, `gameFull`, a streamer move, submitted `e7e5`, survived a dropped connection, and the next `gameFull` carried the move played while offline.

### Debugging Notes
- The first demo run crashed in the demo script, not the adapter. The reconnect's second `gameFull` re-triggered the "streamer plays e2e4" branch, so the mock correctly refused a second streamer move on the bot's turn. Fixed by acting only on the first `gameFull`. Resyncing on reconnect worked as intended.

### Learnings
- This has not been run against the real Lichess API (no bot token in this environment). Request paths and event shapes follow the Lichess Bot API documentation; a smoke test with a real `LICHESS_BOT_TOKEN` is worthwhile before the live demo (Task 25).
- A retried `submitMove` whose first attempt actually succeeded returns 400 "not your turn". Task 10 must treat that error as "check the stream", not as a failed move.
- Lichess uses the challenge id as the game id on acceptance; the mock does the same.
- Reconnecting resets the failure count only when an event arrives, so a server that accepts connections and immediately closes them still hits `maxReconnects` instead of looping forever.

---

## Task 9: Backend API (NestJS + WebSocket)

### Steps Taken
Replaced the placeholder `apps/api/src/server.ts` with a NestJS application (Express platform adapter). New layout under `apps/api/src/`:
1. **Bootstrap:** `main.ts`, `create-app.ts` (shared by `main.ts` and the tests: cookie-parser, CORS for the dashboard origin, `WsAdapter`, shutdown hooks, `nestjs-pino`), `app.module.ts` (`AppModule.forRoot({ config, eventChannel })`).
2. **Providers:** `PrismaService` (extends `PrismaClient`, connects and disconnects with the module lifecycle), `RedisService` (command client plus dedicated subscriber connections), validated config under an `APP_CONFIG` token, `SessionStateService` and `GameManager` from game-core as providers.
3. **Auth:** HS256 JWT (`auth/token.ts`, `node:crypto` only; algorithm pinned, constant-time compare, expiry), `AuthService`, `AuthGuard` (Bearer header, else `cc_session` cookie), `@CurrentUserId()`. `POST /api/auth/dev-login` creates a streamer and returns a token plus an HttpOnly, SameSite=Lax cookie; it is a 404 in production. `GET /api/auth/me`.
4. **REST:**
   - Sessions (all guarded, scoped to the owner): `POST /api/sessions`, `GET /api/sessions`, `GET /api/sessions/:id` (session, latest game, latest round), `POST …/start|pause|stop`, `DELETE /api/sessions/:id`. A session that is missing or owned by someone else is the same 404. State-machine violations are 409.
   - YouTube: `POST /api/youtube/connect` builds the Google consent URL and stores a single-use, 10-minute `state` for the user in Redis. `GET /api/youtube/callback` validates and consumes the state, then answers 501. `GET /api/youtube/broadcasts` answers 501. Token exchange and broadcast listing wait for the YouTube adapter (Task 11).
   - `GET /api/health` (PostgreSQL and Redis; 503 when degraded).
5. **Validation:** `ZodValidationPipe` reuses the schemas in `@crowdchess/contracts`; `ParseUUIDPipe` on ids. `DomainExceptionFilter` maps game-core errors to 404/409.
6. **Realtime:** `EventBus` publishes every event to a Redis channel after validating it against `WSEventSchema`, and every worker (the publisher included) delivers what it receives from Redis. `RealtimeGateway` at `/ws` authenticates on connect (cookie or `?token=`, otherwise close code 4401), then clients send `{"event":"subscribe","data":{"sessionId":"…"}}` for sessions they own. `GameModule` forwards `SessionStateService` transitions (as `session.updated`) and `GameManager` round events onto the bus.
7. **Round deadlines:** `RedisRoundTimer` (in-process timer plus a Redis key holding the deadline) implements game-core's `RoundTimer`.
8. **Tooling:** `apps/api/vitest.config.ts` uses `unplugin-swc` for decorator metadata; its own PostgreSQL schema (`api_test`) via `vitest.global-setup.ts`; test files run serially. Scripts: `dev`, `start`, `demo`, `build` (`tsc --noEmit`).
9. Tests (71 in the API): token (10), auth guard and secret handling (10), REST (22), YouTube (7), WebSocket (10), Redis timer (4), existing infra (8).

### CLI Commands Executed
- `pnpm add @nestjs/common @nestjs/core @nestjs/platform-express @nestjs/websockets @nestjs/platform-ws reflect-metadata rxjs nestjs-pino pino pino-http cookie-parser ws zod` and `pnpm add -D @nestjs/testing supertest @types/* @swc/core unplugin-swc @swc-node/register pino-pretty` in `apps/api`
- `pnpm add zod@^3.24.0` (pnpm picked zod 4 first; the repo uses 3)
- `pnpm tsc --noEmit` (clean after adding `@types/express`)
- `node --import @swc-node/register/esm-register src/main.ts` (smoke boot)
- `pnpm exec vitest run` in `apps/api`
- `JWT_SECRET=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo`
- `pnpm turbo run build test`

### What Was Verified
- Controllers are exercised over real HTTP with `supertest` against a real PostgreSQL schema and Redis, including unauthenticated access to every protected route (401), cross-user access (404), contract-schema checks on responses, 400s with field-level issues, 409s for forbidden transitions.
- WebSocket: 4401 close without or with a bad token; cookie and query-token auth; subscription ownership; events only for subscribed sessions; unsubscribe; fan-out to several connections; **two app instances sharing a Redis channel: a state change made through worker A reaches a client connected to worker B.**
- Demo output: health 200 → 401 without a token → sign in → create (201) → retrieve (200) → invalid body (400) → WebSocket subscribed → `start` → the client received `{"type":"session.updated","status":"CONNECTING_YOUTUBE",…}`.
- Full `turbo build test` passes (API 71 tests).

### Debugging Notes
- **Real bug found by a test:** the validation pipe echoed the submitted value back, because Zod's enum message contains `received 'sekrit-value-123'`. The test "does not echo submitted values" failed. Fixed with our own message builder (`messageFor`). Relevant later, because chat text is untrusted input.
- `JWT_SECRET` from `.env.example` (`your_jwt_secret`) was rejected at startup by the new 32-character check. Correct behaviour; the example file now says to use `openssl rand -hex 32`. The demo takes the secret from the environment.
- The demo failed once on `PORT=0` because the config schema requires 1–65535; fixed by letting the demo listen on port 0 itself.

### Learnings
- NestJS under SWC works for runtime and tests: `@swc-node/register/esm-register` as the Node loader (resolves the workspace packages' `.ts` sources and `.js` import specifiers) and `unplugin-swc` for Vitest. `tsx` and Vitest's esbuild would silently skip constructor injection.
- Node prints a `module.register()` deprecation warning from the SWC loader; harmless for now.
- Deviation from the plan: no `@nestjs/config`. `@crowdchess/config`'s `loadConfig` already validates everything with Zod, so it is exposed as a provider instead.
- The sign-in (`dev-login`) is a development stand-in. Real authentication and rate limiting belong to Task 24 and the setup flow (Task 17).
- Tests that touch PostgreSQL use their own schema per package (`api_test`), which stops cross-package interference when Turbo runs packages in parallel.
- The `.env.example` placeholders for `ENCRYPTION_KEY` are still short; Task 24 will validate them.

---

## Task 10: Core Game Loop Integration

### Steps Taken
1. **Durable move command (outbox).** New Prisma model `MoveCommand` (`roundId` unique, `uci`, `status` PENDING | SENT | CONFIRMED | FAILED, `attempts`, `lastError`, `sentAt`) and migration `20261106200454_move_commands`. `packages/game-core/src/game/outbox.ts` (`MoveOutbox`): `enqueue` (upsert; an existing command is never overwritten), `markSent`, `recordRetryableError`, `markFailed`, `markConfirmed`, `unfinished`. The unique `roundId` is what makes "a round produces at most one bot move" hold even when selection or sending is retried.
2. **Pure state-machine helper.** `eventsToReach(from, to)` in `machine.ts`: the shortest list of game-loop events between two in-game statuses (e.g. `AUDIENCE_TURN → STREAMER_TURN` is `MOVE_SELECTED, MOVE_CONFIRMED`). It lets the loop follow Lichess even after missing intermediate steps.
3. **Chess helper.** `replayMoves(initialFen, uciMoves)` returns the final FEN, the SAN list and who moved last.
4. **Lichess adapter.** `GameAdapter.getAccount()` (the loop needs the bot's id to know its colour). `MockLichess` gained `botColorOnAccept`, challenge variants, `clearFailures()`, `emitState()` and `suppressStatePush`.
5. **Config and contracts.** Optional `LICHESS_BASE_URL`; optional `streamerLichessUsername` on session settings, so an incoming challenge can be matched to a session.
6. **The game loop** (`apps/api/src/orchestrator/game-loop.ts`, a plain class; `orchestrator.service.ts` is the thin Nest wrapper):
   - Listens to Lichess's event stream. A challenge is accepted only if a session is `WAITING_FOR_LICHESS_CHALLENGE` for that player (exact username match first, else a session with no username) and the variant is standard; otherwise it is declined. After accepting, it records a `Game` row at once so a restart can find the game.
   - `gameStart` attaches a game-stream follower for that session. Each `gameFull`/`gameState` goes through one serial queue per game into `reconcile`.
   - **`reconcile` makes our records match Lichess**: replay the moves to get the FEN, `GameManager.syncPosition` (settles the round: CONFIRMED if the bot's move appears, SKIPPED if the position changed), mark the outbox command accordingly, publish `game.state` (and `move.confirmed`), then drive the session status to what the position implies (`STREAMER_TURN` or `AUDIENCE_TURN`, or stay in `MOVE_SUBMITTING` while a move is outstanding). A finished game closes any open round and ends the session (`GAME_ENDED`).
   - **If it is the bot's turn, `playBotTurn`** opens the round, adds the hardcoded bot candidate, closes the round, selects through `GameManager.selectMove`, enqueues the outbox command, and sends it. Every step checks what already exists, so it can be repeated from any point.
   - **Sending:** `dispatch` only sends a PENDING command. Transient failures (network, 5xx after the client's own retries) leave it PENDING and re-try later. A 4xx from Lichess marks it FAILED, SKIPs the round and applies `MOVE_REJECTED`. Auth/not-found errors fail the session.
   - Pause: positions are still recorded but no round is opened and nothing is sent. `POST /api/sessions/:id/resume` supplies the current turn to the state machine and reconciles again.
   - Stop (`ABORT`/`FAIL`): stop following the game, skip any open round, mark the game ABORTED, and abort (fewer than 2 moves) or resign on Lichess.
   - Restart: on boot, games that are ACTIVE and whose session is in a game status are re-attached, and the first `gameFull` reconciles them.
7. `START` now triggers the next setup step (`YOUTUBE_CONNECTED`, since there is no YouTube ingestion yet in Phase 1), so a started session goes straight to waiting for a challenge. `hardcoded-bot.ts` is the Phase 1 move choice (first legal of a short preference list, so tests can predict it).
8. `apps/api/scripts/game-demo.ts` (`pnpm --filter @crowdchess/api demo:game`).

### CLI Commands Executed
- `prisma migrate diff --from-schema-datamodel <old> --to-schema-datamodel <new> --script` into a new migration folder, then `DATABASE_URL=… prisma migrate deploy` and `prisma generate` (same approach as Task 6; `migrate dev` hangs without a terminal)
- `pnpm add @crowdchess/adapters-lichess@workspace:* @crowdchess/chess@workspace:* @crowdchess/modes@workspace:*` in `apps/api`
- `pnpm exec vitest run src/__tests__/game-loop.test.ts` (and the other suites) in `apps/api`
- mutation checks (below)
- `JWT_SECRET=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo:game`
- `pnpm turbo run build test --force`

### What Was Verified
- **Game loop integration tests (13, real PostgreSQL + Redis + `MockLichess`):**
  - Streamer moves, bot responds, game continues: `e2e4 → e7e5`, `g1f3 → g8f6`. Rounds ended CONFIRMED, commands CONFIRMED with one attempt each, the stored FEN equals the Lichess move list, and the dashboard WebSocket received the full ordered `session.updated`/`round.*`/`game.state`/`move.confirmed` sequence.
  - Bot with White moves first.
  - **Game completion:** Lichess resignation → session COMPLETED, game COMPLETED, `endedAt` set, final `game.state` has `isGameOver`, the follower detaches.
  - Challenges from the wrong player or for a non-standard variant are declined; the right one is accepted.
  - Transient failures: two 503s on the move endpoint → the command is retried and exactly one move is played (`attempts: 3`).
  - Lichess refusal (400): command FAILED, round SKIPPED, session back to AUDIENCE_TURN, nothing is resent.
  - A repeated position while a move is awaiting confirmation does not resend it.
  - Pause records moves but the bot waits; resume makes it move. Stop aborts the Lichess game.
  - **Backend restart recovery (3 tests):** (a) crash with the move selected but not sent → the new process sends it once; (b) crash after the move was already played → the new process confirms it from the stream and never sends it again; (c) the streamer moves while the API is down → the new process answers.
- **Mutation checks** (temporarily breaking the code to see the tests fail): disabling position-based confirmation fails 4 tests; removing the PENDING-only guard in `dispatch` initially did **not** fail any test, so the "repeated position" test was added and then caught it; removing the concurrent-transition retry or the resume-into-setup fix fails their new tests.
- Demo output (mock Lichess): start → challenge accepted → three streamer moves each answered by the bot (`e5`, `Nf6`, `Nc6`) with the WebSocket printing `session.updated`, `round.*`, `game.state` and `move.confirmed` in order → resignation → `COMPLETED`.
- Full `turbo build test --force`: config 11, contracts 40, adapters-lichess 53, database 20, game-core 196, chess 49, api 86.

### Debugging Notes
- **Task 9 tests broke** because `START` now continues to `WAITING_FOR_LICHESS_CHALLENGE` on its own. Digging into the failures found real problems, not just stale assertions:
  - `POST …/start` re-read the session after applying the event, so it sometimes returned the later status. It now returns the status that event produced (`TransitionRecord.to`).
  - A streamer's Pause could get a spurious **409** if the game loop's own transition committed between its read and write. `SessionsService.control` now re-validates against the fresh state (up to 3 attempts).
  - A Pause that landed before the setup step left the session paused mid-setup, and Resume never advanced it. A RESUME back into `CONNECTING_YOUTUBE` now triggers the setup step again.
  - Two assertions (exact single `session.updated`, empty event list) were over-specified and are now robust.
- A test position for `replayMoves` castling was illegal (black king attacking f1); fixed the position, not the code.
- First cut of the game-loop test file had a dynamic `await import` inside a non-async callback and a leftover query; cleaned up.

### Learnings
- Following Lichess instead of sequencing our own steps makes crash recovery nearly free: the same `reconcile` runs on a fresh process, and each step looks at what already exists before acting.
- A retried send that succeeded the first time gets a 400 "not your turn" from Lichess. The loop avoids this by confirming from the stream first and by never sending a command that is not PENDING.
- **Known limitation (planned for Task 23):** if Lichess refuses a move, the round for that ply is SKIPPED and cannot be reopened, because `Round` is unique on `(gameId, ply)`. The session returns to `AUDIENCE_TURN` and waits; the bot will not try a different move until Task 23 adds that.
- The game loop currently runs in one process (it listens for transitions through in-process listeners and one Lichess event stream per process). Running several API workers would need a lock or leader for the loop; the WebSocket fan-out already works across workers.
- Run it against real Lichess by setting `LICHESS_BOT_TOKEN` (and optionally `LICHESS_BASE_URL`) and starting `pnpm --filter @crowdchess/api dev`; this has only been exercised against the mock so far.
- `.env.example`: `JWT_SECRET` now documents the 32-character minimum; `LICHESS_BASE_URL` is documented.

---

## Task 11: YouTube Adapter

### Steps Taken
In `packages/adapters/youtube/src/`:
1. `errors.ts`: typed errors (`YoutubeAuthError`, `YoutubeChatEndedError`, `YoutubeChatDisabledError`, `YoutubeChatNotFoundError`, `YoutubeRateLimitError` with `retryAfterMs` and `quotaExhausted`, `YoutubeServerError`, `YoutubeNetworkError`) and `isTransient()` (server, network and plain rate-limit errors are retryable; everything else is not).
2. `oauth.ts`: `YoutubeOAuth` (`authorizationUrl(state)` with offline access and forced consent, `exchangeCode`, `refresh`; error messages carry only Google's error code, never the code, secret or token) and `RefreshingTokenProvider` (reuses the access token until 60 s before expiry, shares one refresh between concurrent callers, `invalidate()`).
3. `client.ts`: `YoutubeClient`: `getChannelId()`, `listBroadcasts()` (maps YouTube lifecycle states to active/upcoming/completed in the contracts `Broadcast` shape), `pollChat(liveChatId, pageToken)` (keeps only `textMessageEvent`, extracting id, author channel id, text and time). On a 401 it refreshes the token once and retries. Error reasons map to the typed errors above.
4. `chat.ts`: `streamChat()`, an async generator: follows `nextPageToken`, honours `pollingIntervalMillis` within `[minIntervalMs, maxIntervalMs]`, drops message ids it has already yielded (`BoundedSet`, bounded memory), retries transient errors with bounded exponential backoff (at least the rate-limit's `Retry-After`), gives up after `maxConsecutiveFailures`, throws permanent errors immediately, and stops promptly on abort. `skipExisting` ignores messages that predate polling.
5. `testing/mock-youtube.ts` (`@crowdchess/adapters-youtube/testing`): mock Google token endpoint and Data API: codes, refresh tokens, expiring access tokens, broadcasts, chats with page tokens, `endChat`/`disableChat`, `failNext`, `repeatWholeChat`, `revokeRefreshTokens`, `expireAccessTokens`.
7. 36 adapter tests; `pnpm --filter @crowdchess/adapters-youtube demo`.

In `apps/api` (finishing what Task 9 left as 501):
8. `security/token-cipher.ts`: `TokenCipher` (AES-256-GCM, key derived from `ENCRYPTION_KEY` with HKDF, random IV, versioned format `v1.iv.tag.ciphertext`). Refresh tokens are never stored in the clear.
9. `YoutubeService`: `connect` uses the adapter's `authorizationUrl`; `callback` consumes the single-use state, exchanges the code, looks up the channel, and upserts `YoutubeConnection` with the encrypted refresh token; `broadcasts` decrypts it and lists broadcasts (hiding finished ones); `clientForUser()` gives chat ingestion (Task 14) a ready client. Revoked access sets the connection to `REVOKED` and answers 401; Google or rate-limit trouble is 503; no connection is 409; a missing `ENCRYPTION_KEY` is 503.
10. Config: optional `YOUTUBE_API_BASE_URL` and `YOUTUBE_TOKEN_URL`; `.env.example` documents the 32-character `ENCRYPTION_KEY`.
11. 20 new API tests (14 YouTube routes, 6 cipher), replacing the Task 9 tests that expected 501.

### CLI Commands Executed
- `pnpm install`; `pnpm add @crowdchess/adapters-youtube@workspace:*` in `apps/api`
- `pnpm exec vitest run` / `pnpm tsc --noEmit` in the adapter and the API
- `pnpm --filter @crowdchess/adapters-youtube demo`
- `pnpm turbo run build test --force`

### What Was Verified
- OAuth: the consent URL has offline access and the state; a code is exchangeable once; bad or reused codes and wrong client credentials are `YoutubeAuthError` with no secrets in the message; a missing refresh token is reported clearly; refresh works, a revoked token is an auth error.
- Token provider: reuse until near expiry, one refresh for ten concurrent callers, recovery after a failed refresh.
- Client: broadcast mapping against the contracts schema, only text messages, page tokens return only newer messages, every chat error reason maps to its typed error, rate limit vs quota exhaustion, one refresh on 401 and no loop when refresh cannot help.
- Chat stream: ordered delivery, `skipExisting`, **no duplicates even when YouTube returns the whole chat on every poll**, interval bounds, backoff and `Retry-After`, give-up after N failures, failure counter reset on success, typed stop when the chat ends (after delivering earlier messages), no retry for permanent errors, prompt abort.
- API: end-to-end connect → callback → stored encrypted → broadcasts; state is single-use and tied to the user; tamper-proof cipher.
- Demo (mock): OAuth, auto-refresh after token expiry, broadcast list, and chat polling that survived a 503 and 15 polls that each repeated the chat, yet every message appeared once and the super chat was skipped.
- Full `turbo build test`: adapters-youtube 36, api 99.

### Debugging Notes
- One chat test failed because of its own design: with `skipExisting`, a message that arrives during a failed first poll is treated as pre-existing once the first successful poll happens. The test now uses a stream without `skipExisting`. This is the intended behaviour (document: messages sent before the first successful poll are "existing").

### Learnings
- Not tested against real Google (no credentials here). Endpoint shapes and error reasons follow the YouTube Data API documentation (`liveChatEnded`, `liveChatDisabled`, `liveChatNotFound`, `rateLimitExceeded`, `quotaExceeded`).
- YouTube quota is the practical constraint: `liveChatMessages.list` costs units per call, so polling at YouTube's own suggested interval (not faster) matters. `minIntervalMs` only raises the floor.
- `ENCRYPTION_KEY` is now required in practice to complete a YouTube connection. Key rotation and envelope encryption remain Task 24.
- The callback currently answers JSON; the setup flow (Task 17) will turn it into a redirect back to the dashboard.

---

## Task 12: Command Parser

### Steps Taken
In `packages/game-core/src/ingestion/`:
1. `parser.ts`: `ChatCommandParser.parse(message, { fen })` returns a `ParsedSubmission` (canonical UCI, SAN, notation, prefix flag, the viewer's raw text, author and message id) or a `Rejection` (`reason`, `message`, `ignorable`, optional `retryAfterMs`).
   - **Accepted forms:** SAN (`Nf3`, `exd5`, `O-O`/`0-0`, `e8=Q`) and UCI (`e2e4`, `E2E4`), bare or with a prefix (`!move e4`, `/m Nf3`, `play e4`, `!e4`). Unicode is normalised (full-width characters, zero-width characters).
   - **Whole message must be the move.** `I think e4 is best`, `e4 e5`, URLs, emoji, `lol`, and 5,000-character spam are all `NOT_A_MOVE`.
   - **Ignorable vs attempt.** Ordinary chat is `ignorable`: no feedback, no record. A real attempt that fails (`ILLEGAL`, `WRONG_SIDE`, `NO_PIECE`, `AMBIGUOUS`, `PROMOTION_REQUIRED`, `GAME_OVER`) is not ignorable. An explicit prefix (`!move`, `!m`, `/play`, `move`) means intent, so `!m banana` gets a `MALFORMED` reply; a bare `!` does not, because `!clip` and `!discord` are other bots' commands.
   - **Lowercase piece letters** (`nf3`) are understood. `b` is read as a pawn move first and as a bishop only when that is the sensible reading.
   - **Idempotency:** the platform message id is remembered (bounded); a repeat is `DUPLICATE_MESSAGE` whatever it contains, and chatter also uses up its id.
   - **Rate limit:** per viewer, default 5 attempts per 10 s. Chatter does not count; attempts do, valid or not.
   - `toSubmissionResult(rejection)` maps onto the shared `SubmissionResult` vocabulary (null for chatter).
2. `rate-limiter.ts`: `SlidingWindowRateLimiter` (injectable clock, `retryAfterMs`, rejected attempts are not counted, idle keys swept so memory is bounded).
3. 70 tests including fast-check properties; demo `pnpm --filter @crowdchess/game-core demo:parser`.

### CLI Commands Executed
- `pnpm add -D fast-check@^4.0.0` in `packages/game-core`
- `pnpm exec vitest run src/__tests__/parser.test.ts`
- `pnpm --filter @crowdchess/game-core demo:parser`
- `pnpm turbo run build test`
- a throw-away script to see how the chess package reports typical chat inputs before designing the leniency rules

### What Was Verified
- Every accepted format and prefix; castling, promotion, capture; unicode tricks; chatter list (including huge and emoji messages); the rejection reasons for real attempts; ambiguity and promotion handling; game over; mapping onto `SubmissionResult`.
- Idempotency: a repeated message id is rejected even if its text changed; the id memory is bounded.
- Rate limiting: burst then block with an accurate `retryAfterMs`, recovery after the window, rejected attempts not counted, viewers independent, failed attempts counted, chatter not counted, reset.
- Properties: the parser never throws on arbitrary strings; strings with no chess characters are always ignorable; random multi-word text is always rejected; anything accepted is legal in the position and re-parses from its own SAN to the same move; every legal move written as UCI (bare and prefixed) is accepted as exactly that move.
- Demo output: valid moves from several viewers accepted, chatter ignored, the duplicate message and the viewer's fourth attempt rejected, illegal moves and `!m banana` answered.
- Full `turbo build test` passes.

### Debugging Notes
- First run of the chatter test failed for `!!!`: a bare `!` was treated as an explicit command prefix, so excitement and other bots' commands would have been answered as errors. Split the prefix into explicit and bare-`!` forms (and a first attempt at the fix still used the wrong flag until the `explicit` result field was added).
- Two expectations in my table were wrong, not the code: the chess package reports `WRONG_SIDE` for `e5` as White (a Black pawn move), which is the more helpful reason.
- My first test run printed the 5,000-character test name; the chatter test now truncates nothing but is only read through the summary line.
- A mutation check (dropping the parser's character whitelist) did not fail any test, because `validateMove` independently rejects the same text. The whitelist is kept as defence in depth.

### Learnings
- Moves are resolved against the position at parse time, so SAN is unambiguous. The pipeline (Task 13) must still re-validate against the round's position, since the position can change between parse and storage.
- The rate limiter and message-id memory are in-process. Task 13 adds the Redis-backed dedup cache; Task 24 moves rate limiting to Redis so it holds across workers.

---

## Task 13: Move Candidate Pipeline

### Steps Taken
In `packages/game-core/src/ingestion/`:
1. `pipeline.ts`: `CandidatePipeline`:
   - `processSubmission(parsedSubmission, roundId)` returns `ACCEPTED` (with the candidate, whether it is a new move, and the round's distinct-move count) or a rejection using the shared `SubmissionResult` vocabulary. In one transaction it checks: the round exists and is `OPEN`; the game is `ACTIVE` and still at the round's ply (stale position); the message was not sent before the round opened; the move is **legal in the game's current position** (re-validated, since the parser may have seen an older one); the message id is not already stored; the same viewer has not already put this move forward; the per-viewer and per-round limits. Then it writes the `ChatEvent` and the `MoveCandidate`.
   - **Idempotency and limits are exact under concurrency:** submissions for one round are serialised with a PostgreSQL advisory lock (`pg_advisory_xact_lock`), on top of the unique keys (`ChatEvent.platformMessageId`; `MoveCandidate(roundId, viewerId, canonicalUci)`).
   - `getLegalCandidates(roundId)`: one entry per distinct move, with the viewers who submitted it, in order of first appearance. `getSubmitters(roundId)` (with display names; for Battle Royale) and `getViewerSubmissions(roundId, viewerId)`.
2. `candidates.ts`: `aggregateCandidates(rows)`. The schema's unique key is per viewer per move, so two viewers suggesting `e5` are two rows; this groups them into one candidate (`submissionCount` = viewers, `voteCount` = votes summed over rows). **`GameManager.selectMove` now uses it too**, so strategies see one entry per move.
3. `dedup-cache.ts`: `DedupCache` port and `InMemoryDedupCache` (TTL, bounded). The pipeline asks it before touching the database and adds to it only **after** a commit, so it can never claim something was stored that was not; a cache that is down or throws is ignored and the database decides. `apps/api/src/ingestion/redis-dedup-cache.ts` is the Redis implementation (shared across workers, keys expire).
4. Contracts: new `REJECTED_ROUND_FULL` submission result; new session setting `maxMovesPerViewer` (default 3). `maxCandidatesPerRound` (default 50) was already there.
5. Tests: 22 pipeline integration tests (real PostgreSQL), 3 Redis cache tests; demo `pnpm --filter @crowdchess/game-core demo:pipeline`.

### CLI Commands Executed
- `pnpm exec vitest run src/__tests__/pipeline.test.ts` (game-core); `pnpm exec vitest run` in `apps/api`
- mutation check (below)
- `pnpm --filter @crowdchess/game-core demo:pipeline`
- `pnpm turbo run build test`

### What Was Verified
- Accepting: stored candidate and chat event with the right fields; real parser output; the same move from different viewers counts together.
- Rejecting, storing nothing: illegal move, closed/skipped/unknown round, game moved on (stale), message older than the round, a move legal for the wrong side.
- Duplicates: same message id (from the cache, from the database with no cache, and 10 concurrent deliveries of the same message → exactly one accepted); same viewer + same move again (kept as an audit event, candidates unchanged).
- Limits: per-viewer cap and per-round cap, with other viewers still able to back an existing move; **both hold under concurrency** (40 simultaneous submissions against a cap of 3 give exactly 3 distinct moves; 12 simultaneous submissions by one viewer give exactly 3).
- Streamer moving during a round: candidates stop counting and new submissions are refused.
- Cache: only written after a successful store; a failing cache does not break processing; in-memory TTL and bound.
- `GameManager.selectMove` hands strategies one aggregated entry per move.
- Mutation check: removing the advisory lock makes both concurrency tests fail.
- Demo output: legal moves accepted and merged (`e5` by alice and bob), chatter ignored by the parser, an illegal move and a duplicate delivery caught, `REJECTED_ROUND_FULL` for a fourth different move while backing an existing move still works, a late message `REJECTED_STALE`.
- Full `turbo build test` passes (game-core and API counts updated below).

### Debugging Notes
- First run: all 15 database-touching tests failed with `Failed to deserialize column of type 'void'`: `pg_advisory_xact_lock` returns `void`, which `$queryRaw` cannot read. Switched to `$executeRaw`.

### Learnings
- **Design decision:** a candidate row is per viewer per move, as the plan's unique constraint says, and the *aggregation* is where "the candidate move" is formed. Anything that picks or counts moves (Democracy in Task 15, Battle Royale in Task 21) must go through `aggregateCandidates` or `getLegalCandidates`, not read rows directly.
- A repeat by the same viewer is `REJECTED_DUPLICATE` and does not change `submissionCount`; spamming cannot inflate a move.
- Because a viewer may put forward up to `maxMovesPerViewer` different moves, "what did this viewer vote for" is ambiguous in Democracy. Task 15 should decide whether a viewer's *latest* submission is their vote (the `Vote` table supports one mutable vote per viewer per round).
- The advisory lock serialises per round only; different rounds and games proceed in parallel.

---

## Task 14: YouTube Ingestion Integration

### Steps Taken
1. **`apps/api/src/ingestion/chat-ingestion.service.ts`** (`ChatIngestionService`, the plan's `chat-ingestion.ts`):
   - `start(sessionId)`: finds the streamer's stored YouTube connection, looks up the selected broadcast's live chat, and begins following it. It resolves once attached, or says why it could not (no connection, broadcast not found or no chat, YouTube unreachable).
   - Each chat message is looked at **only while the session's round is `OPEN`**; otherwise it is dropped before parsing. Otherwise: `ChatCommandParser` (Task 12, one per session, rate limits reset each round) → `CandidatePipeline` (Task 13, with the Redis dedup cache).
   - Accepted candidates mark the round dirty; a **`round.updated`** event (candidates with submitter counts, `totalVotes`) is published at most once per `publishIntervalMs` (default 250 ms) so a burst of chat is coalesced. `flush()` sends anything pending just before a round closes.
   - The chat stream from Task 11 handles polling, rate limits and short outages. If it gives up on a transient error, ingestion reopens it with backoff (up to `maxRestarts`, default 8); the reopened stream reads the gap, which is safe because of message-id and send-time checks. A permanent condition (chat ended/disabled, access revoked, quota spent) or too many restarts stops ingestion; **the game continues** without audience input.
2. **Game loop changes (`game-loop.ts`):**
   - `ChatIngestionPort` interface; `GameLoopDeps.ingestion` is optional.
   - **Setup:** `onSessionStarted` attaches to the chat when the session has a broadcast, then applies `YOUTUBE_CONNECTED`; if attaching fails, the session goes to `FAILED` with the reason in its transition history. A session without a broadcast behaves as in Task 10.
   - **Rounds:** with the chat attached, `playBotTurn` opens the round for `votingDurationSeconds` and returns, and a deadline timer calls it again. At the deadline the round is closed, the placeholder strategy selects the **first candidate**, and the move goes through the outbox as before. If nobody put a move forward, the hardcoded bot move is added as a fallback (`viewerId: 'bot:fallback'`). Without the chat, rounds still close immediately.
   - **Lifecycle:** pause stops reading chat (an open round keeps its deadline); resume reattaches; stop/fail, a finished game, and `COMPLETED` all stop it. A restart picks an open round back up (reschedules or finishes it, depending on its deadline).
3. `firstCandidateStrategy` replaces `hardcodedStrategy` (same logic, honest name; real strategies come in Task 15).
4. Wiring: `ChatIngestionService` provided by `OrchestratorModule` (which now imports `YoutubeModule`); orchestrator listens for `PAUSE`.
5. `MockYoutube` message ids are now random by default (see Debugging).
6. 12 ingestion integration tests; demo `pnpm --filter @crowdchess/api demo:ingestion`.

### CLI Commands Executed
- `pnpm exec vitest run src/__tests__/ingestion.test.ts` (several times, including isolated with `-t`)
- `JWT_SECRET=$(openssl rand -hex 32) ENCRYPTION_KEY=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo:ingestion`
- `pnpm turbo run build test --force`

### What Was Verified
- **Full round lifecycle with mock YouTube and mock Lichess:** chat messages (including `!move e5`, chatter, an illegal move, a duplicate-id delivery) produce candidates `e5×2, Nf6×1, c5×1`; the bot has **not** moved while the round is open; at the deadline the first candidate is played; the round ends `CONFIRMED`; stored candidates and chat events match (no chatter, no illegal move, one copy of the duplicate); the dashboard sees `round.opened → round.updated… → CLOSED → SUBMITTING → CONFIRMED` and `move.confirmed`.
- No audience moves → the bot's own move is played at the deadline, recorded as `bot:fallback`.
- **Submissions outside a round are refused:** messages sent while the streamer is to move, and after the round closed, create no chat events or candidates.
- A burst of 15 submissions produced fewer than 10 `round.updated` events, and the last one contained all 15.
- **Lifecycle:** pause freezes polling (poll count unchanged for 300 ms) and resume restarts it; stop and a finished game stop ingestion; a broadcast that ends stops ingestion while the game continues and the next round is immediate (no voting window); YouTube dropping the connection (6 consecutive 503s, forcing two stream restarts) is recovered and a later submission is accepted; a chat that never recovers is abandoned without affecting the session.
- **Setup failures:** no YouTube connection → `FAILED` with "no active YouTube connection"; unknown broadcast → `FAILED` with "not found or has no live chat"; no broadcast selected → no YouTube needed.
- Demo: candidates appear on the WebSocket as chat arrives (`e5×1` → `e5×1 Nf6×1` → `e5×2 Nf6×1` → `… c5×1`), the round closes at +3.5 s, `e5` (alice's, the first) is played, `move.confirmed` follows.
- Full `turbo build test --force` passes (API 114 tests).

### Debugging Notes
- **The burst test got 12 of 15, then 0 when run alone.** Cause was test state, not product code: the mock's default message ids (`msg-1`, `msg-2`, …) repeat between runs, but the Redis duplicate cache keeps ids for 15 minutes, so messages in a fresh test run were reported as "already stored". Real YouTube ids are globally unique. Fixes: random default ids in `MockYoutube`, and a per-app Redis prefix (`dedupPrefix`) in tests. A side effect worth knowing: the cache is only safe because the ids are unique.
- An unused `prisma` destructure in `playBotTurn` was removed.

### Learnings
- **Two timers close a live round:** `GameManager`'s own (Redis-backed) timer only closes it; the game loop's deadline timer (20 ms later) then selects and sends. Both are idempotent, and either can be lost (restart) without stranding the round, because reconciliation resumes from whatever state it finds.
- `noVoteBehavior` (`SKIP`/`ABORT`) and `gracePeriodSeconds` settings are not used yet; the fallback move is the placeholder behaviour. Task 15 and Task 23 should wire them.
- There is no feedback to YouTube chat (the bot does not reply to viewers); acceptance is visible on the dashboard. Replying needs a write scope (`youtube.force-ssl`) and would cost API quota.
- Ingestion state is per process; with several API workers each would poll the same chat. Same single-worker caveat as the game loop.
- `totalVotes` in `round.updated` is the sum of `Vote` rows, which stays 0 until Democracy voting (Task 15) decides how audience support is counted; `submissionCount` is what changes now.

---

## Task 15: Democracy Mode Strategy

### Steps Taken
Semantics follow the design doc (section 3.2): proposing and voting are separate actions; one mutable vote per viewer per round; "no valid submissions: extend once by a short grace period, then pass/abort according to the session setting. Do not invent an illegal move."

1. **`packages/modes/src/democracy.ts`**: `createDemocracyStrategy({ tieBreak, random })`: the candidate with the most votes wins. Ties (including "nobody voted") go to the tie-break: `RANDOM` (uniform among the tied leaders, injectable random source) or `DETERMINISTIC` (more viewers proposed it, then proposed first). The reason string records what happened (`most votes (3 of 5 votes)`, `tied at 1 vote between 2 moves; chosen at random`). `createStrategy(mode, settings)` returns Democracy for `DEMOCRACY` and null for modes not built yet.
2. **Vote commands in the parser** (`ChatCommandParser`, now returning `ParsedSubmission` (`kind: 'MOVE'`), `ParsedVote` (`kind: 'VOTE'`) or `Rejection`): vote by candidate number (`vote 2`, `!vote 2`, `/v 2`, `#2`, `+2`, `!2`, or just `2`) or by move (`!vote e5`, `vote Nf6`). Votes share the message-id idempotency and the viewer's rate limit. `!vote banana` or `!vote 0` get a reason; "I vote 2 for sure" or a bare `0` are chatter.
3. **`VoteService.castVote`** (`ingestion/voting.ts`): in the same per-round advisory lock as proposals: checks the round is open, in Democracy, not stale, message not repeated; resolves the target against the *aggregated* candidate list (same numbering the dashboard sees); one `Vote` per viewer per round. Outcomes: `VOTED`, `CHANGED` (with the previous move), `UNCHANGED`, or `NO_SUCH_CANDIDATE`, `VOTE_LOCKED` (when `allowVoteChanges` is off), `STALE`, `DUPLICATE`, `ROUND_CLOSED`, `NOT_VOTING`. Each vote message is also stored as a `ChatEvent` (`parsedType: VOTE`).
4. **Proposing a move votes for it** (Democracy rounds only): the viewer's latest proposal is their vote if vote changes are allowed; otherwise only their first counts. `ACCEPTED` outcomes now carry `voted`.
5. **Deadline and grace period in `GameManager`:** `settleDeadline(roundId, graceMs)` and `extendRound`. At the deadline, a round with no *audience* candidates (CrowdChess's own `bot:` fallback does not count) is extended once by the grace period (`round.extended` event, new timer); otherwise it is closed. The manager's own timer and the game loop both go through `settleDeadline`, so the extension can't be pre-empted by an automatic close. `openRound` takes `graceMs`.
6. **Contracts:** new `round.extended` WebSocket event (`WS_EVENT_TYPES` now 8).
7. **Game loop:** rounds use the session mode's strategy (`createStrategy(...)`, else the placeholder), honour `gracePeriodSeconds`, and apply `noVoteBehavior` after the grace period: **SKIP** → CrowdChess plays its own legal move (chess has no "pass"; the move is added as a `bot:fallback` candidate), **ABORT** → the session is aborted (the Lichess game is aborted or resigned). Without the chat attached nobody could have answered, so there is no grace period and the bot's move is immediate.
8. **Ingestion:** vote commands are routed to `VoteService`; accepted votes and vote changes publish `round.updated` (candidates now show real `voteCount`; `totalVotes` is the sum).
9. Tests and demo: 17 strategy tests (modes), vote parsing (+24 parser tests), 18 voting integration tests, 11 deadline/extension tests, 9 Democracy end-to-end tests with mock YouTube and mock Lichess; `pnpm --filter @crowdchess/game-core demo:democracy`.

### CLI Commands Executed
- `pnpm add -D fast-check@^4.0.0` in `packages/modes`
- `pnpm exec vitest run` in modes, game-core, api (many times)
- mutation checks (below); a CPU-contention reproduction loop
- `pnpm --filter @crowdchess/game-core demo:democracy`
- `pnpm turbo run build test --force` (three times in a row at the end)

### What Was Verified
- **Strategy:** highest vote wins regardless of order or how many viewers proposed the move; RANDOM draws uniformly among tied leaders only (checked over 200 draws and with fixed draws), DETERMINISTIC is stable and never touches the random source; all-zero votes is a tie; properties over random tallies (winner always has the maximum votes; a unique leader always wins).
- **Voting:** proposals vote; latest proposal moves the vote; changes are refused when disabled (a first vote is still allowed); number and move targets; `UNCHANGED`; a move proposed by several viewers is one candidate and tallies sum; out-of-range numbers and non-candidates are refused; duplicates, old messages, closed rounds, moved-on positions and non-voting modes are refused; and **one vote per viewer holds under concurrency** (24 simultaneous votes by one viewer, and proposals interleaved with votes).
- **Deadlines:** no change before the deadline; a round with audience moves closes; an unanswered round extends once, announces it, re-arms its timer; a move arriving during the extension is kept; the second deadline closes; bot candidates don't count; 8 concurrent settlers extend exactly once and none closes the extended round.
- **End to end (mock YouTube + mock Lichess):** with `e5` proposed first but `Nf6` backed by more viewers, `Nf6` is played, with reason `most votes (3 of 5 votes)`; vote changes flip the winner and the final dashboard tally shows `e5: 0, Nf6: 3`; DETERMINISTIC and RANDOM ties are reported in the stored reason; an unanswered round announces `round.extended`, uses a late answer if one arrives, otherwise SKIP plays the bot's own move and ABORT ends the session and aborts the Lichess game with no move.
- **Mutation checks:** ignoring the mode's strategy fails the four vote and tie end-to-end tests; zeroing the grace period fails the two extension tests; removing the "someone else extended it" guard fails the concurrency test.
- Demo: proposals and votes with changes (`e5 = 4 | Nf6 = 0` after two switches, then `e5 = 3 | Nf6 = 1`), `SELECTED e5 — most votes (3 of 4 votes)`; DETERMINISTIC and RANDOM ties; unanswered round: `EXTENDED`, then `CLOSED`, `NO_CANDIDATES`.
- Full `turbo build test --force` passes three times in a row (modes 17, contracts 41, game-core 343, api 123).

### Debugging Notes
- **Real bug found by the concurrency test:** when several callers settled a deadline together, the ones that lost the extension race went on to *close* the round that had just been extended. They now re-read and stand down.
- A manager test fired the round timer by hand long before the deadline; a "deadline not reached yet" check I had added made that a no-op. Rather than weaken the check for everyone, the timer's own callback is trusted (a real timer can also fire a millisecond early against `Date.now()`), while the game loop's calls still check the clock.
- My first deterministic tie-break sorted alphabetically, contradicting its own documented rule ("proposed first"); fixed to rely on stable ordering.
- Two parser test expectations were wrong rather than the code (`2` is a vote, so "a bare number is not a move" contradicted itself; after 1.e4 square e2 is empty so the reason is `NO_PIECE`).
- **Two failures that appeared only in the full parallel run, both test bugs:** (a) a Task 11 chat test added its "new" message 5 ms after starting, which on a loaded machine could land before the first poll and be treated as pre-existing; it now waits for the first poll; (b) a Task 14 test counted a viewer's candidates across the whole test schema, so rows left by other test files (the new Democracy tests reuse the same viewer ids) inflated the count to 7; it now counts within the round. Neither reproduced in isolation, which is why the full suite was run repeatedly.

### Learnings
- **SKIP means "CrowdChess plays its own legal move", because a chess game cannot skip a turn.** The design doc says "pass/abort"; if a different meaning of SKIP is wanted (e.g. offering a draw, or resigning), it is a one-place change in `ensureCandidate`.
- A viewer can hold only one vote but may have proposed up to `maxMovesPerViewer` moves; the proposals only widen the choices, the vote is what counts.
- Candidate numbers (`vote 2`) follow the order moves were first proposed, the same order `round.updated` uses; the dashboard (Task 18) must display them with those numbers.
- `Round.resultJson` now also holds `{extended: true}` while a round is open and the selection reason after it closes; anything reading it must tolerate both.
- `gracePeriodSeconds` and `noVoteBehavior` are finally in use; `allowVoteChanges` and `tieBreak` are used too.

---

## Task 15 (revision): No Separate Voting — Proposals Are the Votes

*Requested after Task 15 was committed: "There should ideally be no voting. There's only proposal of moves, which when duplicate acts like voting: more people want to play that move, so the move with the highest number wins."* This replaces the vote mechanics added in Task 15; the grace period, `round.extended`, tie-breaks and fallback behaviour are unchanged.

### Steps Taken
1. **Model:** a viewer proposes a move; viewers proposing the same move are that move's support (`submissionCount` = number of viewers currently proposing it). The move with the most support wins.
2. **One voice per viewer:** a viewer backs one move at a time. A new proposal **replaces** the viewer's earlier one (the old row is kept for the record with `valid = false`, so it no longer counts); proposing the move they already back is a duplicate; going back to an earlier move reactivates its row. Without this rule a viewer could back three moves at once and count three times. `maxMovesPerViewer` was removed; `maxCandidatesPerRound` still caps distinct moves, and a switch can free a place.
3. **Removed:** vote commands in the parser (`vote 2`, `!vote e5`, bare numbers: all chat again), `VoteService`, the `Vote` table (migration `…_remove_votes`), `voteCount` / `totalVotes` in the contracts and strategies, `allowVoteChanges`, `ChatEvent` type `VOTE`.
4. **Renamed:** `votingDurationSeconds` → `roundDurationSeconds`, `noVoteBehavior` → `noProposalBehavior`; `round.updated` now carries `submissionCount` per candidate and `totalSubmissions`.
5. **Strategy:** Democracy ranks by `submissionCount`; reasons read `most support (3 of 5 viewers)` or `tied at 1 viewer between 2 moves; proposed first | chosen at random`.
6. **Dedup cache:** only message ids are cached now (see Debugging).
7. PLAN.md (Task 15 text, the Task 18 voting panel became a how-to-play hint, diagram, requirements, acceptance criterion AC-05), README, and the demos (`demo:democracy`, `demo:pipeline`, `demo:manager`) updated.

### CLI Commands Executed
- `prisma migrate diff --from-schema-datamodel <old> --to-schema-datamodel <new> --script` into a new migration folder, `migrate deploy`, `generate`
- `git checkout fd1912c -- parser.ts parser.test.ts` (the parser's only Task 15 change was vote commands, so the Task 14 version is exactly the right one); `git rm` for `voting.ts` and `voting.test.ts`
- `pnpm exec vitest run` in each package; `pnpm turbo run build test --force`
- the three demos and `demo:ingestion`

### What Was Verified
- Strategy (14 tests): most support wins whatever the order; a move proposed first does not beat a move more viewers proposed; RANDOM tie-break uniform among tied leaders only; DETERMINISTIC picks the move proposed first; properties.
- Pipeline (new tests): replacement frees and moves support; a move nobody backs disappears; returning to an earlier move works and reuses its row (no unique-key clash); a switch can free a place in a full round; **a viewer submitting 12 different moves at once ends up backing exactly one**; 10 viewers proposing the same move at once give one candidate with support 10.
- End to end (mock YouTube + mock Lichess): `e5` proposed first but `Nf6` backed by three viewers vs two → `Nf6` is played, reason `most support (3 of 5 viewers)`, dashboard tally `{e5: 2, Nf6: 3}`; switching viewers move the tally to `{Nf6: 3}` and leave the abandoned proposals on record as invalid; `2`, `vote 1`, `!vote e5`, `+1` are chat and change nothing; ties (random and deterministic), grace period, SKIP and ABORT as before.
- Full `turbo build test --force` passes: modes 14, contracts 40, game-core 306, api 123, database 18.

### Debugging Notes
- **Real bug exposed by the new semantics:** the pipeline's duplicate cache remembered "alice already backs e5", and after alice moved to c5 and back, it wrongly rejected e5 as a duplicate. A viewer-and-move pair is no longer permanently true, so only message ids (which are) are cached; "who backs what" is always read from the database. The "going back to an earlier move" test caught it.
- **Real intermittent bug found in a Task 10 test under full-suite load:** `MoveOutbox.enqueue` used Prisma's `upsert`, which can throw a unique-key error when two callers race, instead of returning the existing row. Fixed by catching the error and returning the winner's command. The test is now 8 rounds of 16 concurrent callers with different moves; without the fix it fails 3 out of 3 runs.
- The pipeline demo collided with the Democracy demo run just before it: chat events outlive their round (their round link is set to null on delete) and message ids are unique across the database. Demos now use run-unique message ids and delete their own chat events.

### Learnings
- With replacement, "the move a viewer backs" is simply their one valid row; every consumer (Democracy now, Battle Royale scoring and Chaos later) reads the same aggregated list, so the semantics hold across modes. For Battle Royale the winners are the viewers whose *final* proposal was the winning move.
- `CrowdChess_Product_and_Technical_Design_v1.md` still describes separate voting (section 3.2, 8.2, 8.4). It is the original design document and was left untouched; PLAN.md and the code are the current truth.

---

## Task 16: Frontend Dashboard Skeleton

### Steps Taken
In `apps/web` (React 19 + Vite 6 + Ant Design 5, strict TypeScript):
1. **Theme (`src/theme/theme.ts`):** one `ThemeConfig` for the whole app. Palette from the board: deep green primary (`#2f6f4f`, the dark squares) on warm paper (`#f4f1ea`), single accent, soft 8px radius, no default shadows, system font stack. Component overrides for Layout, Menu, Card and Button. No violet.
2. **API client (`src/api/client.ts`):** typed calls (`me`, `devLogin`, `getSession`, `createSession`, `controlSession`) with **every response validated against the shared contract schemas**; `ApiError` carries status, message and field issues; 401 is detectable; an unreachable server is status 0. Same-origin with credentials.
3. **Socket (`src/api/socket.ts`):** `ReconnectingSocket`, framework-agnostic. Subscribes to the session when the socket opens and reports `open` only once the server confirms; reconnects with exponential backoff and jitter (500 ms doubling to 15 s, restarting after any successful connection); validates events against `WSEventSchema`; stops for good on close code 4401 (signed out), on a refused subscription, or on `stop()`.
4. **Hooks:** `useSessionEvents(sessionId, onEvent)` (wraps the socket; the callback may change without reconnecting; changing the id re-subscribes; unmount disconnects); `useSession`, `useMe`, `useDevLogin`, `useCreateSession`, `useSessionControl` (TanStack Query); `useLastSession` (localStorage, safe when storage is blocked).
5. **Layout and routes:** `AppLayout` (Header with brand and account, collapsible Sider with navigation, Content), routes `/` → `/setup`, `/setup`, `/dashboard/:sessionId`, and a 404 page. `SetupPage` is the frame for Task 17 (steps outline, plus "open a session by id" with validation). `DashboardPage` loads the session and shows game, round and a live event list, with a connection badge (Live / Connecting / Reconnecting / Signed out / Session unavailable). The status tag follows `session.updated` events.
6. **Dev setup:** `vite.config.ts` proxies `/api` and `/ws` to the API (port 3001), so the browser sees one origin and the session cookie covers REST and WebSocket. Tests run in jsdom with an in-memory `localStorage` and `matchMedia`/`ResizeObserver` stubs.
7. 55 tests: socket (14), API client (11), hook (9), theme (6), pages and routing (15).

### CLI Commands Executed
- `pnpm --filter @crowdchess/web add @tanstack/react-query @ant-design/icons zod @crowdchess/contracts` and `add -D vitest jsdom @testing-library/react @testing-library/jest-dom @testing-library/user-event @testing-library/dom`
- `pnpm tsc --noEmit` and `pnpm exec vitest run` in `apps/web`
- `pnpm --filter @crowdchess/api start` and `pnpm --filter @crowdchess/web dev` in the background; a Node script through `localhost:3000` (the Vite proxy) for the check below
- `pnpm turbo run build test --force` (includes `tsc && vite build`)

### What Was Verified
- **Socket:** subscribes on open and is `open` only after the server's confirmation; valid events delivered in order; junk, non-objects and contract violations dropped; reconnect delays `100, 200, 400, 800, 1000, 1000` ms; backoff resets after a successful connection; re-subscribes on each connection; jitter stays within its bounds; no retry on 4401 or a refused subscription; `stop()` cancels a pending reconnect and ignores late frames; can be restarted.
- **Hook:** connect, subscribe, deliver; callback changes do not reconnect; reconnect shown as `reconnecting` then `open`; unmount closes; switching session re-subscribes; `null` id does not connect; refusal reason is reported.
- **API client:** cookie and JSON headers, endpoints for start/pause/resume/stop, base URL, contract mismatch rejected without echoing data, error bodies, non-JSON errors, unreachable server, empty body.
- **Theme:** tokens inside the provider are ours and differ from the defaults; the brand colour reaches the injected component styles; component overrides present; primary is a green (not violet); ink on paper, muted ink on paper and white on the primary all pass WCAG AA contrast (4.5:1).
- **Pages:** root redirects to setup; brand, account and navigation present; 404 page; development sign-in; session-id form accepts a UUID and rejects other text; the sidebar link to the last dashboard is disabled until one has been opened and then enabled; dashboard shows session/game, connects to `ws://<host>/ws`, shows Live when confirmed, updates its status from a pushed `session.updated`, says when the user was signed out, handles 404/401, explains empty states, disconnects when leaving.
- **Dev proxy, with the real API:** through `localhost:3000` a script signed in (cookie set), created a session, opened a WebSocket **with only the cookie**, subscribed, and received `subscribed`, then `session.updated: CONNECTING_YOUTUBE` and `WAITING_FOR_LICHESS_CHALLENGE` after starting the session.
- Full `turbo build test --force`: web 55 tests; production build succeeds.

### Debugging Notes
- **Real UI bug found by a test:** the "open a session" form's validator threw the raw `ZodError`, whose message is a JSON dump, so a user typing a bad id would have seen a blob of JSON instead of "That is not a session id". It now uses `safeParse` and throws the readable message.
- `window.localStorage` is `undefined` under Node 26 + jsdom here. The app's storage helpers already tolerate that (try/catch, per the rule that browser storage may be unavailable); the test setup now supplies an in-memory one.
- A small type error in a test (a mock with no parameters) fixed with an explicit `_url` parameter.

### Learnings
- **Not verified visually.** The Claude-in-Chrome extension was not connected in this environment, so no screenshot or on-screen check was done. Theme, layout and the reconnect behaviour are covered by tests and by the proxied end-to-end check above, but how the page *looks* in a browser has not been seen. Worth a quick look: `pnpm --filter @crowdchess/api start` (with `JWT_SECRET`), `pnpm --filter @crowdchess/web dev`, open http://localhost:3000, click "Sign in (development)".
- The project's `design-taste-frontend` skill targets marketing sites (photos, shader grounds, hero sections), so only its transferable rules were applied: one token system, plain copy, nothing templated, no violet, equal edges, reduced-motion respected. Its tooling was not used.
- **`react-chessboard` was not installed yet** (the plan lists it for this task). Nothing in the skeleton renders a board, and an unused dependency is worse than adding it in Task 18 where it is first used.
- The production bundle is 1.1 MB (340 KB gzipped), mostly Ant Design. Route-level code splitting is a Task 25 polish item.
- `DashboardPage` shows the raw event list as a development aid; Task 18 replaces it with the board, candidate list (with each move's support and its number) and controls, and Task 19 moves live state into a proper store.
- The dev-login button only appears in dev builds (`import.meta.env.DEV`), matching the server, which refuses `dev-login` in production.

---

## Task 17: Streamer Setup Flow

### Steps Taken
**Backend (what the flow needed that did not exist):**
1. `GET /api/youtube/status` → `{ connected, channelId, channelTitle }`. The channel's display name is looked up live (`YoutubeClient.getChannel()` replaces the id-only call; `getChannelId()` still works); if YouTube can't be asked the connection is still reported, without a name. Never returns tokens. New contract `YouTubeStatusResponseSchema`.
2. **OAuth landing:** Google redirects the browser to `YOUTUBE_REDIRECT_URI`. That is now a page of the web app (`http://localhost:3000/oauth/youtube` in `.env.example`), which hands `code` and `state` to the API's existing callback. The API itself is unchanged apart from the status route.
3. The API's validation messages now say "greater than 0" for a positive-number rule instead of "at least 0" (see Debugging).

**Frontend (`apps/web`):**
4. `pages/SetupPage.tsx` runs an antd `Steps` wizard: **Connect YouTube → Choose a broadcast → Pick a mode → Start**. Choices survive stepping back. "Already created a session?" (open by id) is kept below it.
5. `setup/YouTubeConnect.tsx`: checks the connection (loading / error-with-retry); shows the connected channel by name; "Connect YouTube" asks the API for the consent address and sends the browser to Google, **refusing to follow any address that is not `accounts.google.com`**; "Use a different account"; a clear message if the server has no YouTube configured; "Continue without YouTube chat".
6. `setup/BroadcastSelect.tsx`: antd `Table` with radio selection, status tags (Live now / Upcoming), start time; broadcasts without live chat can't be selected and say so; Refresh; empty, loading and error states (a lost or revoked connection offers "Connect YouTube" again); "Continue without a broadcast".
7. `setup/ModeConfig.tsx` + `setup/config.ts`: antd `Form` with a `Radio.Group` for the mode (Democracy; Battle Royale and Chaos shown but disabled), `InputNumber` for round length (5–120 s), extra time (1–30 s) and most different moves (2–100), a `Radio.Group` for the tie-break, a `Switch` for "end the session if nobody proposes" (with a sentence explaining each position), and the required Lichess username (2–20 letters, digits, `_`, `-`). Defaults come from the shared contract. On submit the values are checked with the **same schema the server uses** before moving on.
8. `setup/SessionCreate.tsx`: review summary, then "Create and start" (create the session, then start it, then open its dashboard). If starting fails after creation, the button becomes "Try starting again" and **only re-sends start**: it never creates a second session. The button is disabled while working.
9. `pages/OAuthCallbackPage.tsx` (`/oauth/youtube`): finishes the connection exactly once (the `state` is single-use, including under React StrictMode), then goes back to `/setup`. Handles the user declining (`?error=access_denied`), other Google errors, an address missing its parameters, and a refused exchange.
10. `useSessionControl` now takes the session id per call, so it can be used straight after creating one.
11. Tests: web 131 (setup config 20, YouTube step 11, broadcast step 10, mode form 17, session creation 7, OAuth page 6, whole wizard 6, plus the earlier 55), API +6 (status route, message wording), YouTube adapter +1.

### CLI Commands Executed
- `pnpm exec vitest run` / `pnpm tsc --noEmit` in `apps/web`, `apps/api`, `packages/adapters/youtube`, `packages/game-core`
- mutation check on the OAuth page's once-only guard; a 20-run loop and old-vs-new comparison for the race below
- `JWT_SECRET=… ENCRYPTION_KEY=… pnpm --filter @crowdchess/api demo:setup`
- `pnpm turbo run build test --force` (three times in a row at the end)

### What Was Verified
- **OAuth trigger:** clicking Connect asks the API for the consent address and redirects to it; a non-Google address is refused with a message and nothing is opened; the server-not-configured case is explained and the flow can continue without YouTube.
- **Callback page:** `code` is URL-decoded correctly, the API is called once (also under StrictMode), the user is returned to setup; declined / incomplete / refused cases are handled without calling the API when there is nothing to send.
- **Broadcast list:** loading → list with statuses; Continue disabled until a choice; chat-less broadcasts disabled; Refresh refetches; empty / 409 / 401 / 503 states; back and skip.
- **Mode form:** defaults; submitted values; username required and pattern-checked (4 bad names); round length, extra time and candidate limit each reject out-of-range values with a message and don't submit; switch explanation; previous answers kept.
- **Session creation:** exact request body (with and without broadcast, with `ABORT` when the switch is on); server's field-level reasons shown; retry doesn't create a second session; no double submission.
- **Whole wizard (real app, routing, mocked network):** full path ends on the new session's dashboard; the skip path never requests broadcasts and sends no `youtubeBroadcastId`; stepping back keeps choices; invalid mode step blocks progress; signed-out visitors are told to sign in.
- **Backend sequence (demo, mock Google):** status (not connected) → connect (consent URL with `redirect_uri=http://localhost:3000/oauth/youtube`) → callback → status (`"Ada plays chess"`) → replayed state refused (400) → broadcasts (finished ones hidden) → create → start → session attaches to the chat and waits for the Lichess challenge.
- Full `turbo build test --force`: three consecutive passes (web 131, api 129, game-core 306, adapters-youtube 37).

### Debugging Notes
- **Real race found in Task 7 code, by a flaky test in a full run:** `GameManager.openRound` decided "is there already a round?" with two separate queries (any active round, then the round for this ply). A concurrent opener committing between them made the first see nothing and the second see an OPEN round, which was reported as a conflict. Reproduced ~50 % of the time in isolation. Fixed by looking up the round for this exact ply first and keeping the active-round check as a fallback; 20/20 passes afterwards, and the test now repeats the race (6 games × 8 openers).
- **Wrong wording found while running the demo:** a round length of `-5` produced "Must be at least 0", though 0 is refused too. The API's validation-message builder ignored whether the bound is inclusive; it now says "Must be greater than 0". Tested.
- First attempt at the new frontend files failed silently: the `setup/` directory didn't exist, so five heredocs wrote nothing (caught by the next `tsc`); recreated.
- The "Lichess event stream stopped: 401 No such token" line printed during the demo is the placeholder `LICHESS_BOT_TOKEN` from `.env` being rejected by real lichess.org. Expected here.
- Two small test-code fixes: a declaration-portability type error for a test helper's return type; a test that clicked "Continue" before the status check had rendered it.

### Learnings
- **Not verified in a browser** (the Chrome extension was not connected). The component and wizard tests run in jsdom and the network sequence is proven against the real API with a mock Google, but the real Google consent screen and the actual page layout have not been seen. To try it for real: set `YOUTUBE_CLIENT_ID/SECRET`, register `http://localhost:3000/oauth/youtube` as an authorised redirect URI in the Google Cloud console, set `ENCRYPTION_KEY` and `JWT_SECRET`, then `pnpm --filter @crowdchess/api start` and `pnpm --filter @crowdchess/web dev`.
- **There is still no real sign-in.** The wizard needs a signed-in user; the only way in is the development sign-in (dev builds only). Real authentication is outside Tasks 16–17 and belongs to Task 24.
- Battle Royale and Chaos appear in the mode list but are disabled until Tasks 21–22.
- The plan listed a "Switch (options)" for the form; the one real boolean option is what happens when nobody proposes, so that is the switch. The old vote-change option no longer exists.
- Settings can't be changed after the session starts (there is no edit endpoint); the form says so.

---

## Task 18: Live Dashboard

### Steps Taken
In `apps/web/src/dashboard/` (installed `react-chessboard` 5.12, which supports React 19):
1. **`state.ts`**: `DashboardState` and a pure `dashboardReducer` over the shared `WSEvent` types, started from the REST answer (`initialState`). Handles `session.updated`, `game.state` (position, turn, move list), `round.opened/extended/updated/closed`, `move.confirmed`, `leaderboard.updated`; ignores events for another session and updates for a round that isn't the current one; keeps a bounded log; a new REST answer replaces everything derived.
2. **`ChessBoardView.tsx`**: read-only `react-chessboard` (dragging off, arrows off), green and paper squares from the theme, drawn from the **streamer's** side (opposite of the bot's colour), an arrow for the leading candidate while a round is open and for the last confirmed move after. Wrapped in an error boundary (see Debugging).
3. **`CandidateList.tsx`**: antd `Table`, moves numbered in the order first proposed, viewers backing each, a `Progress` bar for each move's share of all backers, tags **Leading / Tied / Chosen**, and empty states that depend on whether the round is open.
4. **`HowToPlay.tsx`**: the chat syntax (`e4`, `Nf3`, `e2e4`, `!move e4`), that viewers act in the chat and not on this page, that the same move adds support, and that each viewer backs one move at a time. Says nothing about voting.
5. **`SessionControls.tsx`**: status as a coloured tag in words ("Your move", "Viewers are choosing", "Waiting for your challenge on Lichess"…); Pause / Resume / Stop / Start only where the state machine allows them (`availableActions`); **Popconfirm for Pause and Stop** (Stop says it ends the Lichess game and can't be undone); the action in flight shows loading and blocks the others; refusals show the server's message; nothing offered once the session has ended.
6. **`MoveHistory.tsx`**: score-sheet table, one row per full move, latest move emphasised. **`RoundTimer.tsx`**: antd `Statistic.Countdown` to the round's deadline; restarts from the new deadline and shows "Extra time" when the round is extended; plain text when nothing is counting down.
7. **`LiveDashboard.tsx`** puts it together in an antd `Row`/`Col` grid (board and moves on the left, session, round and how-to-play on the right, stacking on narrow screens). `DashboardPage` now only loads the session and renders it.
8. Contracts: exported the `CandidateSummary` and `LeaderboardEntry` types.
9. Tests: 84 under `src/dashboard` (board 7, candidates 8, how-to-play 4, move history 4, timer 8, controls 21, reducer 17, live dashboard 15) and the page tests updated to the new dashboard; web total 215.

### CLI Commands Executed
- `pnpm --filter @crowdchess/web add react-chessboard`
- a throw-away probe test to see what the board renders in jsdom (64 squares, 32 pieces, disabled drag handles) before writing the board tests
- `pnpm exec vitest run src/dashboard`, `pnpm tsc --noEmit`, `pnpm build` in `apps/web`
- `pnpm turbo run build test --force`

### What Was Verified
- **Board:** draws any FEN; follows position changes; read-only (every draggable is `aria-disabled`); orientation from the streamer's side; ignores bad highlight values.
- **Candidates:** numbering, counts and percentages (`33%`/`50%`/`17%`), Leading vs Tied vs Chosen, no division by zero, empty states, numbers stay with their moves as support shifts.
- **Controls:** the allowed actions for all 10 statuses; Stop and Pause only fire after confirmation; declining sends nothing; Resume and Start act immediately; busy and error states.
- **Timer:** counts down, stops at 00:00, restarts on extension, correct messages for no round / closed / confirmed.
- **Live updates (fake socket):** `game.state` moves the pieces and fills the move list; `session.updated` changes the status and the available controls (Pause becomes Resume; a finished game removes the controls); a **whole round** runs through open → proposals appear and shift → timer ticks → extension → close → chosen move marked → confirmed; events for another session and contract-violating messages are ignored; controls call the right API endpoints.
- Full `turbo build test --force`.

### Debugging Notes
- **Real robustness bug found by a test:** `react-chessboard` measures its squares when it animates a position change and **throws if they have no width**. jsdom always gives zero width, but so would a real board inside a hidden or collapsed container, and the exception would have blanked the whole dashboard. The board is now fenced by an error boundary that shows the FEN instead and recovers on the next position change. The jsdom failure became the test for it. `LiveDashboard` has an `animateBoard` prop so tests can switch animation off.
- Antd's `Popconfirm` doesn't finish closing in jsdom (no CSS), so the "declining does nothing" test asserts the behaviour (no action sent), not the animation.
- A query for table rows also matched the move-history table; it is now scoped to the round card.

### Learnings
- **Not seen in a browser** (the Chrome extension isn't connected here), so the layout, colours and animation are untested visually. Task 19 adds a mock backend that replays a round so the dashboard can be looked at without Lichess or YouTube.
- On a page load mid-game, the REST response doesn't contain the move list or the candidates, so the move history and candidate list start empty until the next event. Task 19 extends the session endpoint to include them and refetches after a reconnect.
- The dashboard currently holds its state in a component; Task 19 moves it into a shared store.

---

## Task 19: WebSocket Real-Time Integration

### Steps Taken
1. **The REST answer now carries live detail** (`GET /api/sessions/:id`, contract + `SessionsService`): `game.moveList` (standard notation, replayed from the last position Lichess reported; empty rather than wrong if the stored moves don't replay from the standard start) and, for the latest round, `candidates` (one per move, same order and shape as `round.updated`), `totalSubmissions` and `extended`. Without this, refetching after a reconnect would have erased the move list and candidates that events had built.
2. **`dashboard/DashboardStore.tsx`**: one provider holds the dashboard state (`dashboardReducer`) and keeps it right. Whenever the feed opens (first connection and every reconnect) it fetches the session over REST and rebuilds the view from the answer. Events that arrive while that request is in flight are kept and replayed on top of the answer; a refresh superseded by a newer one is ignored; if a refresh fails the last known state stays and `resync` says so (with a retry). `useDashboard()` gives components the state, connection and resync status.
3. **`dashboard/ConnectionAlert.tsx`**: an antd `Alert` only when something is wrong: "Connection lost, showing the last known state while we reconnect" (clears itself when back), "Live updates stopped" (signed out), the server's reason when it refuses the session, and "Could not refresh the dashboard" with Try again. Nothing is shown when all is well. `ConnectionBadge` still shows Live / Reconnecting.
4. **Edge case: the streamer moves during a round.** The reducer remembers the position a round opened on (`fenAtOpen`). If `game.state` reports a different position while the round is open, the round is voided locally (status SKIPPED, candidates cleared) even if the server's `round.closed` is late or lost; a straggling `round.updated` for a voided round is ignored; the next `round.opened` starts clean. Clock-only or en-passant differences in the FEN don't count as a change.
5. `useSessionEvents` takes an `onConnectionChange` callback, called synchronously when the connection state changes (see Debugging).
6. **Mock backend for the demo** (`apps/web/scripts/mock-backend.ts`, `pnpm --filter @crowdchess/web mock:backend`): speaks the real REST and WebSocket protocol and plays a scripted game with real round lifecycles (viewers' support grows and shifts, round closes, the most supported move is played). `POST /__drop` cuts every WebSocket; `POST /__streamer-moves-early` moves the streamer mid-round. To watch it: `VITE_API_TARGET=http://localhost:3101 pnpm --filter @crowdchess/web dev`, open `http://localhost:3000/dashboard/550e8400-e29b-41d4-a716-446655440000`.
7. Tests: store 16, reducer 29 (including full-REST starting state, the streamer-moves-early cases, out-of-order events), **8 integration tests against a real WebSocket server**, API +6 for the richer endpoint. Web 249, API 135.

### CLI Commands Executed
- `pnpm --filter @crowdchess/web add -D ws @types/ws tsx @crowdchess/chess@workspace:*`
- `pnpm exec vitest run src/dashboard` (many times), `pnpm tsc --noEmit`
- mutation checks (below)
- the mock backend run with `ROUND_SECONDS=4`, driven by a Node client (events, REST mid-round, drop, early streamer move)
- `pnpm turbo run build test --force` (three consecutive passes at the end)

### What Was Verified
- **All event types** are handled: `session.updated`, `round.opened/extended/updated/closed`, `game.state`, `move.confirmed`, `leaderboard.updated`.
- **Integration (real `ws` server on localhost, real TCP):** a whole round with every component following (status, board, move list, timer, candidates re-ranking, Chosen, confirmed); a **dropped connection** (warning shown, reconnect, resubscribe, rebuild from the server: the game had moved on and the round had finished while away); the **whole server going down and coming back** on the same port; events arriving right after reconnecting applied on top of the refreshed state; **no reconnect loop when refused with 4401**; the streamer moving mid-round, with and without the server's own close event, and a straggler from the voided round ignored.
- **Store:** fetch on open; rebuild after a reconnect keeps the candidates (they come from REST now); events during the refresh are replayed; a stale refresh answer is ignored; failure keeps the state and offers retry; no extra fetch while the connection stays open; leaving the page mid-refresh is silent.
- **Mutation checks:** removing the replay fails 2 store tests; removing the supersede check fails 1; reverting the open-instant buffering (below) fails the new test.
- **Mock backend** (client script): subscribed → `session.updated` → `round.opened` → 9 `round.updated` → `round.closed` CLOSED → SUBMITTING → CONFIRMED → `move.confirmed`; REST mid-round returned the move list and the candidates (`e5:3,c5:1`); `/__drop` reconnected a client; `/__streamer-moves-early` logged "the round is void".

### Debugging Notes
- **Real race found in the store (and fixed):** the event buffer only started in an effect *after* the connection reached "open". An event arriving between the subscription being confirmed and that effect was applied but not buffered, so the REST answer (computed earlier) that landed next overwrote it. Buffering now starts synchronously when the socket reports "open" (through the new `onConnectionChange`), and `refresh()` keeps whatever was already caught. A new test reproduces the gap deterministically by delivering the confirmation and an event in one batch; it fails on the old behaviour.
- **jsdom's `WebSocket` is unusable under Node 26** ("must be an instance of Event": two different `Event` classes), so the integration tests use the `ws` client through the socket's injectable factory. Still real TCP to a real server; only the client class differs.
- **The board redraws a tick after the state changes** (the library defers it), so assertions about pieces must `waitFor`; two of my own tests asserted too early and flaked.
- **Load-related timeouts, not logic bugs:** the longest wizard test (typing through four steps), a 1000-case property test, a cold-start chess test, a 2-second real-timer API test and RTL's 1 s `waitFor` default all exceeded their limits when the whole workspace's tests ran at once. Raised the suite timeouts (web 20 s, game-core and chess 30 s, API 30 s) and RTL's `asyncUtilTimeout` to 5 s.
- One shell command killed itself: `pkill -f "mock-backend"` matched its own command line. Using `pkill -f "[m]ock-backend.ts"` avoids it. A deliberately CPU-saturated stress run was started and then interrupted at the user's request; it is not part of the verification.

### Learnings
- Events have no sequence numbers, so the design is "REST is the truth after any gap; events are absolute state, replayed on top". That only works because the events are absolute (each carries the full new value) and the REST answer now carries the same detail.
- The session endpoint recomputes the candidate list on every request. Fine for a dashboard that fetches on (re)connect; it would need caching if many clients polled it.
- A custom start position would show an empty move list after a refresh (see step 1); standard chess is the only variant accepted anyway.
- Visual check still outstanding (no browser extension): the mock backend is there so the page can be watched.

---

## Task 20: End-to-End Democracy Demo

### Steps Taken
1. **Test harness (`apps/api/scripts/e2e-harness.ts`, `pnpm --filter @crowdchess/api e2e:harness`):** one process running the **real API** (PostgreSQL schema `e2e`, freshly migrated; Redis database 5) with the mock Lichess and mock YouTube/Google standing in for the outside world, plus a **control server** (port 3302) that lets a test, or a person, play the streamer on Lichess and the viewers in the chat: challenge, streamer move, finish game, issue a Google authorization code, say something in chat, read back "what is still open" (`/state`), the session transition history, and `/reset`. It has to be its own process because the API needs the SWC loader for decorator metadata, which Playwright's transpiler does not provide.
2. **`apps/e2e` (Playwright 1.65, system Chrome via `channel: 'chrome'`, so no browser download):** starts the harness and the web app (Vite on port 3300, proxying `/api` and `/ws` to the API) and runs the tests in a real browser, one at a time. Google's consent screen is replaced by answering the navigation to `accounts.google.com` as Google would after approval (redirect back with a real one-time code from the mock and the `state` the app asked for).
3. **Four tests (`tests/democracy.spec.ts`):**
   - **A full Democracy game (Appendix B steps 1-7; AC-01, 02, 03, 05, 08):** development sign-in, Connect YouTube, choose the live broadcast, configure Democracy, create and start; challenge → the bot accepts; the board is drawn from the streamer's side; the streamer plays e4 on Lichess and the board, move list and status follow; the round opens with a countdown; viewers propose `e5`, `Nf6`, `!move Nf6`, `g8f6` and chat; the dashboard shows `Nf6` leading with 3 viewers (75 %) against `e5` with 1; nothing is played while viewers are still choosing; at the deadline `Nf6` (not the first-proposed `e5`) is chosen and sent **exactly once**; the dashboard shows the new position, the move in the history and "Your move"; the session passed through `CONNECTING_YOUTUBE → WAITING_FOR_LICHESS_CHALLENGE → GAME_READY → STREAMER_TURN → AUDIENCE_TURN → MOVE_SUBMITTING → STREAMER_TURN` in that order; a second round then opens clean after the streamer's next move.
   - **Rejections (AC-04):** a message sent before the round (stale), chatter, `!move banana`, an illegal move, a blocked king move, castling when impossible, and the same viewer proposing the same move three ways: none changes the candidates (one move, one backer); the one valid move is played once; late answers after the round closed go nowhere.
   - **Pause and stop (AC-09):** pause asks first and stops reading chat (the poll count freezes, a message sent while paused is not taken); resume restarts it and the bot plays the move viewers had proposed; stop asks first and says what it does; afterwards the controls are gone, the Lichess game is ended, **no game stream is left open, chat polling has stopped for good, and no round-deadline timer is left in Redis**.
   - **Game over on Lichess:** two rounds to fool's mate, the result arrives, the session becomes `COMPLETED` (event `GAME_ENDED`), streams are released, and the history shows `Qh4#`.
4. **Demo:** `pnpm e2e:demo` runs the full game headed with slow motion so a person can watch Appendix B steps 1-7 in the browser. `pnpm e2e` runs all four.
5. Mocks gained `openGameStreams`, `openEventStreams`, `chatPolls` and `reset()` (tested), used for the cleanup checks.
6. UI: `RoundTimer` has a `round-countdown` test id (present only while a round is actually open); signing in now refreshes everything that failed while signed out (see Debugging).

### Appendix B steps 8-9 (Battle Royale, Chaos, participation summary)
Not part of this task: steps 1-7 are Democracy. Battle Royale and Chaos are Tasks 21-22.

### CLI Commands Executed
- `pnpm install` (adds `@playwright/test`), `pnpm --filter @crowdchess/e2e exec playwright test` (many runs; three consecutive full passes at the end)
- two mutation runs (below)
- `pnpm turbo run build test --force` (twice)

### What Was Verified
- **Acceptance criteria:** AC-01 (authorize YouTube and pick a live broadcast through the wizard), AC-02 (challenge accepted, session moves to `GAME_READY`/`STREAMER_TURN`), AC-03 (a legal SAN move appears on the dashboard as soon as it is sent; UCI and prefixed forms too), AC-04 (stale, chatter, malformed, illegal, duplicate), AC-05 (the move most viewers proposed is played, once), AC-08 (position, move history, turn on the dashboard follow what Lichess confirms), AC-09 (pause/stop and cleanup).
- **Mutation checks:** making the game loop ignore the mode's strategy turns the full-game test red ("expected Nf6, received e5 Chosen"); making pause not stop chat reading turns the pause test red (chat polls kept rising: expected 18, got 29).
- Full `turbo build test --force`: 22 tasks (including the new package's type-check) pass twice: web 250, api 135, game-core 306, chess 49, contracts 40, adapters 54 + 38, modes 14, database 18.

### Debugging Notes
- **Two defects in my own first tests:** a `Continue` selector also matched "Continue without a broadcast", and a cell named `1` matched both the row number and the viewer count. Both fixed with exact matching and by addressing the column.
- **The UI showed "Time left to propose" even when no round existed** ("No round yet" underneath), so a test waiting for that text sent chat before the round opened and the messages were (correctly) dropped as stale. It also made a bot reply in one test come from the *fallback* move instead of the viewer's, a false pass that the later assertions caught. The countdown now has its own test id, and every test waits for it before the audience speaks.
- **Real UI bug found by planning the flow:** after the development sign-in, the setup page's YouTube-status query had already failed (401) and stayed failed until a reload. Sign-in now invalidates everything except the user; there is a unit test for it.
- The suite initially shared Redis database 0 with development and the other tests; the harness's cleanup (and its "no deadline keys left" assertion) would have interfered with them. It now uses Redis database 5.

### Learnings
- Run with `pnpm e2e`; it needs Google Chrome, PostgreSQL and Redis (`docker compose up -d`), takes about a minute, and is kept out of `turbo test` on purpose (its `test` script just says how to run it).
- A viewer's message that arrives in the moments between the streamer's move and the round opening is dropped, because there is nothing to answer yet. That is deliberate (it is how stale answers are refused) but it means viewers who type instantly after the streamer moves will occasionally miss the round. The dashboard shows the countdown only once the round is open.
- Only the *outside* world is mocked. A genuine run against Lichess and YouTube needs real credentials and has not been done.

---

## Task 21: Battle Royale Mode

### Steps Taken
1. **`packages/modes/src/battle-royale.ts`:** `createBattleRoyaleStrategy` chooses the move exactly as Democracy does (the move most viewers proposed, ties by the session's tie-break); `POINTS_PER_WIN = 10`; `scoreRound(backers)` returns one 10-point award per **distinct** viewer backing the played move and never for CrowdChess's own `bot:` fallback moves; `rankScores` orders the scores and numbers them, equal points sharing a rank (1, 2, 2, 4) with a stable order. `createStrategy` now returns it for `BATTLE_ROYALE`.
2. **`packages/game-core/src/game/scores.ts`:** `ScoreService.awardRound(roundId)` runs once Lichess has confirmed the move. In one transaction, under the same per-round advisory lock the candidate pipeline uses, it finds the viewers whose current proposal is the played move, adds their points to the `Score` table (their latest chat name wins, an unknown name never erases a known one), and records `scored: true` plus who was paid on the round. A second call, a restart or a race returns nothing and pays nothing. It does nothing for other modes, for rounds that are not confirmed (so they can be paid later), skipped or unknown rounds. `leaderboard(sessionId)` returns the ranked top 10. No schema change was needed.
3. **Game loop:** after a confirmed move it awards the round and publishes `leaderboard.updated` (only when someone scored). If recording the points fails, the game carries on and the round is retried at the next reconcile.
4. **REST:** `GET /api/sessions/:id` now includes `leaderboard`, so a dashboard that reloads or reconnects gets the standings.
5. **Dashboard:** a `Leaderboard` card (rank, viewer, points; an explanation when empty) shown in Battle Royale only; the how-to-play text explains the 10 points and that each viewer scores once per round. The setup wizard offers Battle Royale (Chaos stays unavailable until Task 22).
6. **Farming:** a viewer scores once per round however many times or ways they proposed the move (they hold one live proposal), a viewer who left the winning move before the round closed scores nothing, and the bot's fallback moves score nobody.
7. Tests: modes 16 new (scoring, ranking, properties), `ScoreService` 15 integration tests (PostgreSQL), API 6 end-to-end tests with mock Lichess and YouTube, web 16 new, Playwright 2 new. Demo: `pnpm --filter @crowdchess/api demo:battle-royale`.

### CLI Commands Executed
- `pnpm exec vitest run` in modes, game-core, api, web; `pnpm exec playwright test` in `apps/e2e` (many times; two consecutive passes of all 6 at the end)
- mutation checks (below)
- `JWT_SECRET=… ENCRYPTION_KEY=… pnpm --filter @crowdchess/api demo:battle-royale`
- `pnpm turbo run build test --force` (twice)

### What Was Verified
- **Scoring (AC-06):** viewers who proposed the played move each get 10 and nobody else; totals add up across rounds (alice 10 → 20 → 30; bob and carol shift; a new viewer enters); ranks re-order and ties share a rank; a viewer who switched to the winning move scores, one who switched away does not; the same viewer proposing the move several ways scores once; a round played with the bot's own fallback scores nobody and is not retried; Democracy rounds score nothing; scores are per session and are removed with the session.
- **Pay once:** 8 concurrent awards of the same round paid exactly once; repeating returns nothing; the round keeps its other stored details.
- **Not yet confirmed:** a round still being submitted scores nothing, then scores correctly once Lichess confirms.
- **End to end (API, mocks):** two rounds over a real game: WebSocket `leaderboard.updated` events (`alice 10, bob 10` → `alice 20, bob 10, carol 10` with the right ranks), stored totals, the same standings over REST; exactly one event per scored round; a failed award does not disturb the game and is paid at the next reconcile.
- **End to end (real Chrome):** the wizard offers Battle Royale; the leaderboard card appears empty with its explanation; after round 1 it shows alice and bob at 10 (carol, who backed the losing move, absent); after round 2 `1 alice 20 / 2 bob 10 / 2 carol 10`; a page reload shows the same standings; a round with no proposals leaves it empty.
- **Mutation checks:** removing the "already scored" check fails two tests; removing the lock fails the concurrency test every run; removing the call to the scoring step makes the browser test fail (leaderboard stays empty).
- Full `turbo build test --force` passes twice (modes 30, game-core 321, api 141, web 266, others unchanged); the Playwright suite passes twice (6 tests).

### Debugging Notes
- A batch of edits aborted halfway because one anchor comment had been reworded in Task 14 (the edit helper writes only at the end, so nothing was half-applied for that file, but earlier files in the batch were); re-applied the remainder with the right anchor. Same thing happened once in the web tests where a regex did not exist.
- **My own test was wrong:** a lone proposer of Nf6 against a lone proposer of e5 is a tie, and the default tie-break is random. The test now gives Nf6 a second backer.
- **Small real defect:** a round where nobody scored still published an empty `leaderboard.updated`; it now publishes only when someone scored.
- **A comment promised a retry that did not exist** (scoring failures were logged and forgotten). It now exists: the unscored round is remembered on the game run and retried at the next reconcile, and there is a test.
- The wizard's `/Democracy/` radio selector became ambiguous because Battle Royale's description mentions Democracy; selectors are now anchored (`/^Democracy/`).

### Learnings
- The leaderboard shows the top 10 (`LEADERBOARD_SIZE`); the table keeps everyone.
- Scores are by the viewer's YouTube channel id, so one person using several accounts can still collect several scores. Nothing in the platform can distinguish them; that is a limit of the design, not a bug.
- Points are only paid after Lichess confirms the move, so a refused or void move pays nothing.
- Battle Royale shares Democracy's selection rule; making it different later (for example weighting by streaks) only needs a different strategy and a different `scoreRound`.

---

## Task 22: Chaos Mode

### Steps Taken
1. **`packages/modes/src/chaos.ts`:** `createChaosStrategy({ weighting, cap, random })` picks one proposed move at random. **UNIFORM** (default): every different move has the same chance, however many viewers proposed it. **WEIGHTED:** a move's share equals its backers, capped at `CHAOS_WEIGHT_CAP = 3`. Candidates are already one per distinct legal move and each viewer backs one move at a time, so a viewer repeating a message adds nothing. The recorded reason says what happened (`picked at random from 3 moves; every move equally likely; this one had a 33% chance`). `chaosOdds()` gives each move's probability (the dashboard shows these). `describeSelectionRule()` gives the rule's label and explanation for every mode.
2. **Settings and contracts:** new session setting `chaosWeighting` (`UNIFORM` | `WEIGHTED`, default UNIFORM). `createStrategy` returns Chaos for `CHAOS`, so the game loop needed no change.
3. **Dashboard:** a **selection-rule tag with a tooltip** on the round card for every mode ("Uniform random", "Weighted random", "Most viewers wins"); in Chaos the candidate table shows each move's **chance** of being picked instead of its support and names no leader; the how-to-play text explains Chaos.
4. **Setup wizard:** Chaos is offered. Choosing it moves the round length to 12 s (10 to 15 s per the design; changed back when switching mode, unless the streamer typed their own value), replaces the tie-break question with "how the random pick works" (every move equally likely, or likelier with more viewers behind it, up to 3 each), and the review step describes it.
5. The selected move is re-validated against the position by the game manager exactly as in the other modes.
6. Tests: modes 18 new (distribution, cap, spam, properties), game-core 6 new integration tests including a **property test across random positions** that the played move is always legal and always one that was proposed, API 5 end-to-end tests with mocks, web 16 new, Playwright 2 new. Demo: `pnpm --filter @crowdchess/modes demo`.

### CLI Commands Executed
- `pnpm add @crowdchess/modes@workspace:*` (web), `pnpm add -D tsx` (modes)
- vitest in modes, game-core, api, web; `playwright test -g Chaos`, then the full Playwright suite
- `pnpm --filter @crowdchess/modes demo`
- `pnpm turbo run build test --force`

### What Was Verified
- **Uniform:** fixed draws land in equal quarters regardless of backers; 4,000 random picks give each of four moves 800 to 1,300 (the move with 100 backers gains nothing).
- **Weighted:** shares of 1:2:3 of 6 for 1, 2, 3 backers; **a hundred viewers weigh the same as three** (odds `0.25 / 0.75`, not `1/1001 : 1000/1001`); 6,000 random picks land within the expected bands; a zero count still has weight 1.
- **Spam prevention (properties):** odds always add up to 1; with weighting, no move is ever more than 3x as likely as another; adding viewers beyond the cap never changes anyone's odds. In the database a viewer repeating the same message six times is one entry.
- **Always legal (property, 25 random positions with random proposals plus junk rows, either weighting, any draw):** the played move is legal and was proposed. Illegal rows in the database are never offered to the strategy.
- **End to end (mocks):** a Chaos round plays one of the three proposed moves and stores how it was chosen; weighted mode is read from the session settings and used; no leaderboard or scores; with no proposals the bot still plays so the game isn't stuck; the contract rejects an unknown weighting.
- **End to end (real Chrome, AC-07):** the wizard shows 12 s and the weighting question; the tag reads "Weighted random" and its tooltip explains the cap; with alice repeating `e5` five times plus bob and carol on e5 and dan on Nf6, the table shows e5 with **3** viewers (alice counted once), chances **75 % / 25 %**, no "Leading"; one of the two proposed moves is played, once, marked Chosen; no leaderboard. The uniform test shows 50 % / 50 % with 5 viewers against 1.
- Full `turbo build test --force` (22 tasks) and the Playwright suite (8 tests) pass.

### Debugging Notes
- Type nits from the `as const` fixture (a literal `'UNIFORM'` blocked `'WEIGHTED'`) and a Chaos summary test that re-rendered outside the query provider; both test-side.
- Existing tests that compared whole request bodies had to learn the new `chaosWeighting` field, and the "Chaos is unavailable" expectation was inverted.

### Learnings
- Randomness can't be asserted exactly in a browser test, so AC-07 is checked by what must hold for any draw (membership, the shown odds, once only), while the exact draw-to-move mapping is tested with injected random sources.
- The odds shown on the dashboard come from the same function the strategy uses, so what viewers are told and what happens can't drift apart.
- The cap is a constant (3), not a setting. If streamers need to change it, it is one new field.

---

## Task 23: Reliability & Error Handling (AC-10)

### Audit first
Before writing code I traced each failure the plan lists. Already handled: Lichess stream reconnect with backoff (each reconnect starts with `gameFull`, which `reconcile` turns into the truth), the durable `MoveCommand` outbox, restart recovery (`GameLoop.recover`), transient send retry, YouTube chat restarts with backoff. Real gaps found:
1. A Lichess game stream that gave up **failed** the session.
2. A move refused by Lichess skipped the round, but `Round` is unique on `(gameId, ply)`, so a new round could never open: the bot was stuck on its turn.
3. When YouTube chat gave up, the game carried on with 1-second rounds, i.e. the bot playing alone.
4. A resend after an ambiguous timeout could be refused ("not your turn") and treated as a real refusal even though the first attempt had landed.
5. Resuming did not insist on the chat being available.

### Changes
- **Schema**: `Round.attempt` (default 1); unique is now `(gameId, ply, attempt)`. Migration `20261107120000_round_attempt` (written by hand, applied with `prisma migrate deploy`; `migrate dev` hangs non-interactively).
- **GameManager**: a ply gets a new attempt only if the previous one was skipped with `LICHESS_REJECTED`, up to `MAX_ROUND_ATTEMPTS = 3`. Any other skip still conflicts (one ply, one round).
- **GameLoop**:
  - rejection → `MOVE_REJECTED`, then reconcile reopens a fresh round if it is still the bot's turn; on the 3rd refusal → `FAIL` (needs a person);
  - before treating a refusal as real, re-read the outbox: if the command is no longer PENDING the game already moved on;
  - `followGame` loops: adapter gave up → `PAUSE` and reopen the stream every `streamRetryMs` (reconcile records the game meanwhile; streamer presses Resume); auth/not-found → `FAIL`;
  - `onChatLost`: YouTube gave up → `PAUSE` ("fix the connection, then resume"); broadcast ended → `ABORT`;
  - `resume` re-attaches the chat first and throws `ResumeBlockedError` (HTTP 409 with the reason) if it cannot.
- **ChatIngestionService**: `onGaveUp` hook, `ended` true for `YoutubeChatEndedError`.
- **Test tooling**: `MockYoutube.clearFailures`; e2e harness control routes `/lichess/fail`, `/lichess/drop`, `/youtube/fail`, `/youtube/end-chat`, with quick retry timings.

### Tests added/changed
- game-core: 3 manager tests (reopen after refusal, cap at 3, no reopen for other skips).
- api: refusal now asks again (2 rounds, FAILED+CONFIRMED commands, one move on the board); 3 refusals → FAILED; Lichess stream gives up → PAUSED → game recorded while paused → resume plays on; chat failure → PAUSED, resume refused (409) then works; broadcast end → ABORTED.
- Playwright `reliability.spec.ts` (AC-10): Lichess drop + first two sends fail → exactly one move; YouTube chat lost → Paused, bot did not play alone; broadcast ends → Stopped, streams released.

### Commands
```
pnpm --filter @crowdchess/game-core test
pnpm --filter @crowdchess/api test
pnpm e2e                                   # 11 tests
pnpm --filter @crowdchess/api demo:reliability
pnpm turbo build test --force              # 22/22
```

### Debugging notes
- First e2e failure was the test, not the code: round length 3 is below the wizard's minimum of 5, so "Create and start" never enabled.
- First ingestion test attempt expected resume to be refused while chat requests failed, but attaching only needs `liveBroadcasts`; the chat failing later pauses again. The refusal case is now `liveBroadcasts` failing.
- `pkill -f "playwright test"` killed its own shell (exit 144) — don't match on a string the command itself contains.
- The dev database needed `prisma migrate deploy` before the demo.

### Learnings
- "Reopen" is a data-model question: the uniqueness that guaranteed one move per ply had to learn about a legitimate retry.
- A game that continues without its audience is worse than a pause; make the human decide.

---

## Task 24: Security Hardening

### Audit first
Already in place from earlier tasks: JWT auth guard on every protected route, ownership checks (`findOwned` → 404 for other people's sessions), single-use user-bound OAuth `state` in Redis, AES-256-GCM refresh-token encryption, Zod validation that never echoes values, header/cookie redaction in logs, HttpOnly + SameSite=Lax cookie, in-process per-viewer chat limiter, bounded candidates. Gaps closed in this task:

| Gap | Fix |
|---|---|
| Encryption keyed every value directly with the master key | **Envelope encryption** (`v2`): random data key per value, wrapped by the HKDF-derived master key; `v1` still readable |
| Rate limits were in-process and per round only | **Redis sliding-window limiter** (atomic Lua) for HTTP (per user, else per IP; named policies `default`/`auth`/`control`, 429 + `Retry-After`) and for chat (per viewer and per session, across workers) |
| Cookie auth with no CSRF layer beyond SameSite | **Origin check** on state-changing requests carried only by the cookie; explicit `Authorization` requests pass |
| No security headers; body size unbounded | nosniff, X-Frame-Options DENY, CSP `default-src 'none'`, no-store, HSTS in production, no `X-Powered-By`; JSON body limit 100kb |
| No audit trail | `AuditService`: one structured pino line per event (`auth.login`, `auth.rejected`, `session.access_denied`, `csrf.blocked`, `rate_limit.exceeded`, `oauth.state_invalid`, `chat.rate_limited`); drops credential-looking fields |
| Chat display names stored raw | `sanitizeDisplayName` strips control / zero-width / bidi-override characters, collapses spaces, caps length |
| Logged URLs contained one-time OAuth `?code=&state=` | request serializer logs the path only |
| CORS default was :5173 but the dashboard is on :3000 | new `CORS_ORIGINS` env (default `http://localhost:3000`), used for both CORS and the CSRF check |

### Files
`apps/api/src/security/{token-cipher,audit.service,redis-rate-limiter,rate-limit,http-security,sanitize,security.module}.ts`; wiring in `app.module.ts` / `create-app.ts`; `@RateLimit('auth'|'control')` on sign-in, OAuth start/callback and session mutations (reads use the default); ingestion limits in `chat-ingestion.service.ts`.

### Tests
- `security.test.ts` (16): limiter windows/sliding/keys/concurrency (50 parallel callers, exactly 10 allowed); sanitizer; audit field filtering; unauthenticated access to five routes → 401 + audited; other streamer's session → 404 on get/start/pause/stop/resume + audited; 429 with Retry-After and per-user isolation; CSRF (foreign origin and missing origin → 403, own origin / reads / bearer → OK); cookie flags; OAuth state unknown / another user's / replayed → 400; headers, body limit → 413, a 500 not leaking the DB error text.
- `token-cipher.test.ts`: v2 format, fresh data key each time, tampering with each of the six parts, v1 compatibility.
- `log-hygiene.test.ts`: runs the whole connect flow capturing every log line and response; refresh token, ciphertext, client secret, session token, encryption key, OAuth code and state appear nowhere they should not (and logging is proven on).
- `ingestion.test.ts`: viewer flood limited in Redis (reported once), other viewers unaffected; hostile display name stored sanitized.

### Commands
```
pnpm --filter @crowdchess/api test          # 169 tests
pnpm --filter @crowdchess/api demo:security
pnpm turbo build test --force               # 22/22
pnpm e2e                                    # browser suite, now also exercising cookie auth + CSRF check
```

### Debugging notes
- ` ` written through a shell heredoc became a literal line separator and broke the sanitizer's regex; use `\p{Zl}\p{Zp}` property classes instead.
- `nestjs-pino` keeps a static root logger, so a custom log stream only works for the first app in a process → the log-capture test lives in its own file.
- `rest.test.ts` signs in far more often than 20/min on one app; it raises the `auth` limit (the limiter works per app instance via a random Redis prefix, so other tests never share counters).
- TypeScript narrowed `NODE_ENV` after the production early-return, so a `secure: NODE_ENV === 'production'` cookie flag on the dev-only sign-in route is dead code; left `secure: false` with a comment.

### Known gaps (honest list)
- Real streamer sign-in (Google/OAuth identity) is still the development-only `dev-login`; everything above protects the routes once a real login issues the token.
- WebSocket upgrade requests are not rate limited (they require a valid token); master-key rotation is supported by the `v1`/`v2` prefixes but there is no re-encryption job.

---

## Task 25: Deployment & Demo Polish

### What was built
- `Dockerfile.api` (stages `deps` → `build` → `runtime`): installs only the API's workspace closure, generates the Prisma client, **type-checks** (a type error fails the image), runs as the non-root `node` user. The workspace packages export TypeScript source, so the API starts through SWC's ESM loader (as `pnpm start` does) from `apps/api`. `infra/docker/api-entrypoint.sh` runs `prisma migrate deploy` first (idempotent, takes Prisma's lock, never prompts). HEALTHCHECK on `/api/health`.
- `Dockerfile.web`: Vite build → nginx. `infra/docker/nginx.conf.template` serves the SPA (history fallback, hashed assets cached for a year, page `no-store`), proxies `/api` and `/ws` (upgrade headers) to `${API_UPSTREAM}`, `/healthz`. Security headers in `security-headers.conf`, included per location (nginx drops server-level `add_header` in any location that sets its own).
- `infra/docker/docker-compose.yml` (included by the root `docker-compose.yml` with `project_directory: .`): `postgres`, `redis`, `api`, `web` with health-gated `depends_on`; profile `e2e` adds `e2e-harness` (API + mock Lichess + mock YouTube + control server on its own DB schema and Redis db 5) and `web-e2e` (same nginx image, port 3300). `POSTGRES_PORT` makes the published DB port configurable.
- `E2E_EXTERNAL=1` / `E2E_BASE_URL` in `playwright.config.ts` to run the suite against already-running containers; `E2E_BIND` for the harness.
- `README.md` (Docker run, env var table, demo guide, reliability/security summary), `docs/ACCEPTANCE.md` (every AC and every Appendix B step → the test that proves it), `.env.example` (`CORS_ORIGINS`, `POSTGRES_PORT`).

### Verified
```
docker build -f Dockerfile.api -t crowdchess-api .            # ok
POSTGRES_PORT=55432 docker compose up -d --build              # all four services healthy
curl http://127.0.0.1:3000/{,healthz,api/health}              # nginx page, ok, {"status":"ok",postgres,redis}
  sign-in + create session through the proxy with the cookie  # 201; same request with a foreign Origin -> 403
  WebSocket via nginx with a bad token                        # closed 4401 (reached the API)
docker compose --profile e2e up -d --build e2e-harness web-e2e
E2E_EXTERNAL=1 pnpm e2e                                       # 11 passed (1.8m): all three modes + AC-10, through nginx + CSP
pnpm turbo build test --force                                 # 22/22
```

### Debugging notes
- `pnpm install` in the image: pnpm 12 refuses unapproved build scripts (`ERR_PNPM_IGNORED_BUILDS` for `@swc/core`) → added it to `pnpm-workspace.yaml` allow lists.
- API container restart-looped with `Cannot find package '@swc-node/register'`: `--import` resolves from the working directory and the loader is a dependency of `apps/api`, not the root → start from `apps/api`.
- `localhost:3000` returned Vite's dev page: a local dev server holds `[::1]:3000` while the container holds `127.0.0.1:3000`; check with `127.0.0.1`, not `localhost`.
- nginx security headers were missing on the page (see above) → snippet included per location.
- **All browser tests timed out in Docker**: the production build had no "Sign in (development)" button (it was `import.meta.env.DEV` only), so the containerised app could not be signed in to at all. Added `VITE_DEV_LOGIN` (build arg, default `true` in the image; the API still refuses dev sign-in when `NODE_ENV=production`).
- `docker compose down` also removes the shared Redis container (volume kept); recreate with `docker compose up -d redis` before running unit tests.
- The compose project reads the repo `.env`; a too-short `JWT_SECRET` there stops the API with "JWT_SECRET must be at least 32 characters" (a shell `JWT_SECRET=…` overrides it).

### Known limits
- No real streamer sign-in yet (development sign-in only); the stack runs `NODE_ENV=development` by default for that reason.
- The API runs TypeScript through SWC rather than from compiled output (workspace packages export source), so the runtime image carries the whole install.

---

## Dev-environment functional test plan

Written after Task 25 as `docs/DEV_TEST_PLAN.md`: the keys and accounts needed (table), one-time setup for a Lichess bot account (new account, `bot:play` token, irreversible upgrade) and for Google Cloud / YouTube (API enabled, OAuth consent in Testing mode with test users, Web-application client, redirect `http://localhost:3000/oauth/youtube`, a scheduled unlisted broadcast with chat), how to start the stack, and three levels of testing:

- **L0 no keys**: the automated suites and demos.
- **L1 real Lichess only**: sessions without a broadcast (the bot plays its own move), challenge, moves both ways, game end, pause/resume/stop (T-01…T-08).
- **L2 real chat**: audience rounds, the three modes (T-10…T-23), outages and restart recovery (T-30…T-36), security spot checks (T-40…T-45).

Plus SQL snippets to watch transitions, the move outbox and proposals, a symptom → cause troubleshooting table, cleanup, and an honest list of what only mocks have exercised so far.

---

# Hardening plan: real sign-in, Lichess verification and production readiness

A second plan of 12 tasks ("H1"–"H12", so they don't collide with Tasks 1–25 above). The code is the source of truth where it differs from PLAN.md: the API is NestJS on its Express adapter, and the web app uses Tailwind v4 with neobrutalism components (not Ant Design).

## Task H1: Configuration hardening, proxy and secure cookie
### Steps
- `packages/config/src/env.ts`:
  - New variables: `ALLOW_DEV_LOGIN` (`true`/`false`, parsed to a boolean, default false), `TRUST_PROXY` (proxy hop count 0–10), `GOOGLE_SIGNIN_REDIRECT_URI`, `LICHESS_REDIRECT_URI`, `LICHESS_OAUTH_CLIENT_ID`, `LICHESS_OAUTH_URL`.
  - A `superRefine` that runs only in production. It requires `JWT_SECRET`, `ENCRYPTION_KEY`, `LICHESS_BOT_TOKEN`, `LICHESS_REDIRECT_URI`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REDIRECT_URI` and `GOOGLE_SIGNIN_REDIRECT_URI`, and needs both secrets to be 32+ characters. Messages name variables, never values.
- `apps/api/src/create-app.ts`: `app.set('trust proxy', TRUST_PROXY)` on the `NestExpressApplication` when set, before any middleware.
- `apps/api/src/auth/auth.service.ts`: `sessionCookieOptions(config)` (HttpOnly, SameSite=Lax, path `/`, `Secure` in production). `auth.controller.ts` uses it for setting and clearing the cookie, replacing the hardcoded `secure: false`.
- `infra/docker/nginx.conf.template`: `/ws` now forwards `X-Forwarded-For` and `X-Forwarded-Proto`, like `/api/` does.
- `infra/docker/docker-compose.yml`: `TRUST_PROXY: ${TRUST_PROXY:-1}` for the API.
- `.env.example`: documents `TRUST_PROXY` and the production-required list.
- Tests:
  - `apps/api/src/__tests__/test-app.ts`: `productionConfig()`, a config that passes the production checks, and `idleLichessAdapter`, so production-config apps never contact the real Lichess.
### Commands
```
pnpm --filter @crowdchess/config test
cd apps/api && pnpm build && pnpm vitest run src/__tests__/security.test.ts src/__tests__/rest.test.ts src/__tests__/auth-guard.test.ts
env -i PATH="$PATH" HOME="$HOME" NODE_ENV=production DATABASE_URL=… REDIS_URL=… node --import @swc-node/register/esm-register src/main.ts   # demo
docker compose up -d --build && docker compose ps
pnpm turbo build test
```
### Verified
- **Config unit tests (17):** production with nothing set names all 8 missing variables at once. Short secrets are rejected without being echoed. Development and test need none of them. `ALLOW_DEV_LOGIN` and `TRUST_PROXY` parse and reject bad values.
- **Integration tests:**
  - With `TRUST_PROXY=1`, two `X-Forwarded-For` addresses get separate rate-limit buckets.
  - Without it the header is ignored, so a client can't choose its own bucket.
  - The production cookie is `Secure; HttpOnly; SameSite=Lax`, and the development cookie is not `Secure`.
- **Demo:** a production start without secrets exits with code 1, listing every missing variable and no values.
- **Docker:** all four services are healthy, `/api/health` responds through nginx, and the API container has `TRUST_PROXY=1`.
- **Full run:** `pnpm turbo build test` passes 22/22 tasks, with 182 API tests.
### Learnings
- The old config test "coerces NODE_ENV" assumed production starts with no secrets. That is exactly what changed, so it now uses `test`.
- An app started with a production config has a bot token and would stream from the real lichess.org during tests. `idleLichessAdapter` stops that.
- **Deviation from the plan:** production also requires `LICHESS_BOT_TOKEN` and `LICHESS_REDIRECT_URI`. Without the token no game can be played. Without the redirect URI, Lichess verification (required for every session) can't run.

## Task H2: WebSocket hardening
### Steps
- `apps/api/src/security/origins.ts` (new):
  - `allowedOrigins(config, override?)` builds the single list of allowed browser origins. It reads `CORS_ORIGINS`, the `corsOrigins` override or the default `http://localhost:3000`, and strips trailing slashes.
  - The list is provided as `ALLOWED_ORIGINS` by `AppModule.forRoot`. `create-app.ts` reads it for CORS and the CSRF check, so CORS, CSRF and the WebSocket all use the same list.
- `apps/api/src/gateway/realtime.gateway.ts`:
  - Authenticates with the session cookie only; `?token=` is gone.
  - An upgrade whose `Origin` isn't allowed is closed with the new code `4403` (`WS_CLOSE_FORBIDDEN_ORIGIN`) and audited as `ws.origin_blocked`.
  - A request with no `Origin` is accepted: it isn't a browser page, so it has no ambient cookie to abuse.
- `apps/web/src/api/socket.ts`: `4403` is a final `rejected` state with a reason the dashboard shows. It doesn't retry.
- Every test and demo script that used `?token=` now sends the `Cookie` header: `websocket`, `battle-royale`, `chaos`, `democracy`, `game-loop` and `ingestion` tests, plus `demo`, `game-demo`, `ingestion-demo` and `battle-royale-demo` scripts.
- `docs/ARCHITECTURE.md` updated.
### Commands
```
cd apps/api && pnpm build && pnpm vitest run src/__tests__/websocket.test.ts src/__tests__/security.test.ts
cd apps/web && pnpm vitest run src/api/socket.test.ts && pnpm exec tsc --noEmit -p .
pnpm turbo build test
pnpm e2e
docker compose up -d --build   # then a node ws client against ws://127.0.0.1:3000/ws with a dev-login cookie
```
### Verified
- **API WebSocket tests (14):**
  - A bad cookie gets 4401.
  - A token in the query string alone gets 4401.
  - `Origin: https://evil.example` with a valid cookie gets 4403, and the event is audited.
  - The dashboard's origin is accepted, including when the config entry has a trailing slash.
  - A connection with no Origin is accepted.
  - The existing subscription and multi-worker tests still pass.
- **Web:** the socket test shows 4403 → `rejected` with no retry and the reason reported.
- **Full run:** `pnpm turbo build test` passes 22/22 (API 186, web 318). `pnpm e2e` passes 19/19, so the live dashboard works through the Vite proxy with the Origin check active.
- **Docker, through nginx:** evil origin → `closed 4403`, `http://localhost:3000` → accepted, no Origin → accepted.
### Learnings
- Vite's proxy `changeOrigin: true` rewrites `Host`, not `Origin`, so the browser's real origin reaches the API and the check works in development too.

## Task H3: Reconnect chat after a restart
### Steps
- `apps/api/src/orchestrator/game-loop.ts`, `recover()`:
  - **Sessions in a game:** reattaches the YouTube chat for every recovered session that isn't `PAUSED` and has a broadcast, before following the game, so the first reconcile sees the audience.
  - **Sessions waiting for the challenge:** sessions in `WAITING_FOR_LICHESS_CHALLENGE` with a broadcast are reattached too. The plan didn't list them, but they had the same bug: the game would start with no chat.
  - **Sessions still connecting:** sessions left in `CONNECTING_YOUTUBE` finish that step through `onSessionStarted`.
  - Sessions are recovered in parallel, so one slow YouTube call doesn't hold up the others.
- New `reattachChat()`: if the chat can't be attached, or `ingestion.start` throws, the session is paused with the reason "could not reattach the YouTube chat after a restart: …". The bot never plays alone.
- `apps/api/src/__tests__/ingestion.test.ts`: new `restart recovery` block with 4 tests.
### Commands
```
cd apps/api && pnpm build && pnpm vitest run src/__tests__/ingestion.test.ts -t "restart recovery"
git stash push apps/api/src/orchestrator/game-loop.ts && pnpm vitest run … && git stash pop   # tests against the old code
pnpm turbo build test
pnpm e2e
```
### Verified
- **Mid-game restart:**
  - Chat is followed again.
  - The next round lasts the full `roundDurationSeconds`, not the 1 s used without chat.
  - A viewer's `Nf6` is played instead of the bot's fallback `e5`.
- **Chat unreachable at restart:** the session pauses with the reason, and the streamer's next move gets no bot reply while paused.
- **Waiting for the challenge:** chat is followed again.
- **Half-way `CONNECTING_YOUTUBE`:** the session reaches `WAITING_FOR_LICHESS_CHALLENGE` with chat attached.
- **Regression check:** against the old `recover()`, all 4 tests fail. With the fix all 4 pass.
- **Full run:** `pnpm turbo build test` passes 22/22 (API 190). `pnpm e2e` passes 19/19.
- **Demo:** the mid-game test is the plan's demo. Two separate app instances run against the same database and mocks, with a "crash" in between.

## Task H4: Flood limits before database work
### Steps
- `apps/api/src/ingestion/chat-ingestion.service.ts`:
  - `handle()` now runs the Redis flood limits (`withinLimits`) first. Before, it did two database lookups (game, then open round) for every chat line, ahead of the limits.
  - The open round and its position are remembered per run (`run.openRound`) and looked up only when unknown.
  - The remembered round is forgotten when:
    - a `round.opened`, `round.closed` or `game.state` event arrives for the session (the service subscribes to the `EventBus`);
    - the pipeline answers `REJECTED_ROUND_CLOSED` or `REJECTED_STALE`.
  - The pipeline re-checks round status, ply and legality inside its advisory lock, so a stale entry can only cause one rejection, never a wrong candidate.
- `apps/api/src/__tests__/ingestion.test.ts`: new test "a flood over the chat's limit costs no database lookups". It sends 40 messages from 40 viewers with a session limit of 3. Three candidates are stored, and the open round is looked up at most once.
### Commands
```
cd apps/api && pnpm build && pnpm vitest run src/__tests__/ingestion.test.ts
git stash push apps/api/src/ingestion/chat-ingestion.service.ts && pnpm vitest run … -t "costs no database" && git stash pop   # against the old code
pnpm turbo build test
pnpm e2e
```
### Verified
- **New test:** with the fix it passes, with at most 1 round lookup. Against the old code it fails with "expected 40 to be ≤ 1": one lookup per message, flood or not.
- **Existing chat tests:** all ingestion tests (19) pass, including full rounds, flood per viewer, pause/resume, YouTube drops and restart recovery.
- **Full run:** `pnpm turbo build test` passes 22/22 (API 191). `pnpm e2e` passes 19/19, including all three modes.
### Learnings
- `vi.spyOn(prisma.round, 'findFirst')` makes Prisma's delegate method lose its `this`, and every lookup then returns nothing. Spy through a bound copy instead.
- The first version of the test only counted the new query's exact shape, so it also passed against the old code. Counting every `findFirst` for an OPEN round fixed that. Running each new test against the old code is how this was caught.
- A stale cache can't drop the first message of a new round in practice. Before a round opens, the streamer's move publishes `game.state` and the previous round's `round.closed` arrives, and both clear the cache. Chat is polled at most once a second.

## Task H5: Back off on failed move submissions, then pause
### Steps
- `apps/api/src/orchestrator/game-loop.ts`, `dispatch()`, for network trouble or Lichess being down:
  - The wait before each re-send doubles from `retryDelayMs` (default 5 s), capped at `maxRetryDelayMs` (default 60 s).
  - After `maxSendAttempts` failures in a row (default 8, about 4 minutes: 5+10+20+40+60+60+60 s), the session pauses with "Lichess is unreachable: sending <uci> failed N times in a row (last: …). The move will be sent on resume."
  - The command stays `PENDING`. Resuming runs the reconcile that already exists, which sends the same command again.
- Failures are counted in memory per game run (`run.sendFailures`), not from `MoveCommand.attempts` as the plan said. A pause resets the count, so resuming gets a fresh series of attempts instead of pausing again after one failure. `attempts` is still incremented and shows the total.
- Both settings are available on `GameLoopDeps` and `OrchestratorOptions`.
- `apps/api/src/__tests__/game-loop.test.ts`: new test "waits longer after each failed send, pauses when Lichess stays unreachable, and sends the move on resume".
### Commands
```
cd apps/api && pnpm build && pnpm vitest run src/__tests__/game-loop.test.ts -t "sending the move"
git stash push apps/api/src/orchestrator/{game-loop,orchestrator.service}.ts && pnpm vitest run … -t "waits longer" && git stash pop   # against the old code
for i in 1 2 3 4 5; do pnpm vitest run src/__tests__/game-loop.test.ts -t "waits longer"; done   # timing test, checked for flakiness
pnpm turbo build test
pnpm e2e
```
### Verified
- **Backoff:** with base 40 ms and a cap of 4 attempts, the gaps grow (about 40, 80 and 160 ms, each more than 1.4× the previous).
- **Pause:** the session pauses with the reason, nothing is sent while paused, and the command is `PENDING` with `attempts: 4`.
- **Resume:** after Lichess is back, `e7e5` is played once, the command is `CONFIRMED` and there is only one command.
- **Regression check:** against the old code the test fails, because the gaps stay constant. The test passed 5 runs out of 5.
- **Existing tests:** the existing retry and refusal tests still pass. The e2e AC-10 outage test (two failed sends, retried at 0.3 s and 0.6 s) still passes.
- **Full run:** `pnpm turbo build test` passes 22/22 (API 192). `pnpm e2e` passes 19/19.

## Task H6: User identity fields and dev-login gating
### Steps
- **Schema:** `packages/database/prisma/schema.prisma` adds these `User` fields, all nullable so development users work:
  - `googleSub`, unique
  - `email`
  - `lichessUserId`, indexed
  - `lichessUsername`
  - `lichessVerifiedAt`
- **Migration:** `migrations/20261203120000_user_identity/migration.sql`, hand-written in Prisma's style.
- **Contracts:** `packages/contracts/src/api/index.ts` adds `LichessUsernameSchema`, `AuthUserSchema` (`id`, `displayName`, `lichessUsername | null`) and `MeResponseSchema`. The web client uses the shared schema instead of its own copy.
- **API sign-in:**
  - `AuthService.devLoginAllowed` is `ALLOW_DEV_LOGIN && NODE_ENV !== 'production'`. Otherwise `POST /api/auth/dev-login` is a 404.
  - Dev-login takes an optional `lichessUsername`, stored as verified (`lichessUserId` lowercased, `lichessVerifiedAt` set).
  - `/me` and dev-login return `lichessUsername`.
- **Flag turned on:** `ALLOW_DEV_LOGIN=true` is set in `testConfig()`, in the e2e harness and in every demo script.
- **Config files:**
  - `.env.example` sets `ALLOW_DEV_LOGIN=true` with a comment.
  - Compose sets `ALLOW_DEV_LOGIN: ${ALLOW_DEV_LOGIN:-true}`, which production ignores.
  - The local `.env` got `ALLOW_DEV_LOGIN=true` appended. It's git-ignored and the line is not a secret. Without it, `pnpm dev` sign-in would stop working.
- **Test fixtures:** the web fixtures for `/api/auth/me` and the mock backend include `lichessUsername`.
### Commands
```
pnpm --filter @crowdchess/database db:generate
docker exec crowdchess-postgres-1 psql -U crowdchess -d crowdchess -c 'CREATE DATABASE crowdchess_shadow_check'
npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url …/crowdchess_shadow_check --exit-code   # "No difference detected."
npx dotenv -e ../../.env -- prisma migrate deploy && pnpm db:migrate   # "Already in sync"
cd apps/api && pnpm vitest run src/__tests__/rest.test.ts
pnpm turbo build test && pnpm e2e
docker compose up -d --build api   # entrypoint applies migrations; dev-login through nginx
```
### Verified
- **Migration:** the hand-written migration matches the schema exactly (`migrate diff` exit code 0). It applies to the development database, and `pnpm db:migrate` reports "Already in sync".
- **Dev-login gating:** a 404 in production even with the flag, and a 404 when the flag is unset.
- **Lichess username:** `lichessUsername` is stored as verified and returned by `/me` (validated with the shared schema). An invalid username gets 400.
- **Full run:** `pnpm turbo build test` passes 22/22 (API 194, web 318). `pnpm e2e` passes 19/19.
- **Docker:** the entrypoint reports "7 migrations found, no pending". Dev-login through nginx returns `lichessUsername`.
### Learnings
- Point `prisma migrate diff` at a separate throwaway database for the shadow, not a `?schema=` on the main one. With a schema parameter it compared the wrong schemas and reported every table as changed.

## Task H7: Google sign-in API
### Steps
- **`packages/adapters/youtube`:**
  - `src/id-token.ts` (new): `GOOGLE_SIGNIN_SCOPES` and `parseGoogleIdToken(idToken, { clientId })`. It checks `iss` (Google), `aud` (our client id), `exp` and `sub`, and returns `{ sub, email, name }`. The signature isn't checked, which Google's docs allow only for a token our server got straight from Google's token endpoint. The doc comment says so.
  - `oauth.ts`: `authorizationUrl(state, { scopes, redirectUri, prompt })`, `exchangeCode(code, { redirectUri })` (returns `idToken` when present) and a `clientId` getter.
  - `testing/mock-youtube.ts`: `issueCode({ identity })` makes the token endpoint return the identity scopes and an unsigned test `id_token`. `tokenRedirectUris` records each exchange's `redirect_uri`.
- **`apps/api/src/youtube/youtube.service.ts`:**
  - `startSignIn()` stores a one-time Redis state in its own namespace (`crowdchess:google:signin-state:`), so a YouTube-connect state can never finish a sign-in. It returns the consent URL for `openid email profile` plus `youtube.readonly`, with `GOOGLE_SIGNIN_REDIRECT_URI`.
  - `completeSignIn()` consumes the state, exchanges the code with the same redirect URI and reads the ID token. It upserts the `User` by `googleSub`, keeping the name and email current. It stores the YouTube connection through `storeConnection()`, shared with `completeCallback()`. A YouTube failure there doesn't block sign-in.
- **`apps/api/src/youtube/google-signin.controller.ts` (new):**
  - `POST /api/auth/google` returns `{ redirectUrl }` and sets an HttpOnly `cc_signin` cookie holding the state.
  - `GET /api/auth/google/callback` requires the state to match that cookie (constant-time compare). This stops login CSRF: a link someone else started can't sign a victim into another account. It then sets the session cookie and audits `auth.login` with `method: google`.
  - Failures are audited as `oauth.state_invalid` or `auth.login_failed` and return 400. With Google not configured, the routes return 503.
- **Contracts:** `GoogleSignInResponseSchema`, `GoogleSignInCallbackQuerySchema`.
- **E2E harness:** `GOOGLE_SIGNIN_REDIRECT_URI`, and `POST /control/youtube/code` accepts `{ identity }`.
### Commands
```
cd packages/adapters/youtube && pnpm build && pnpm test
cd apps/api && pnpm build && pnpm vitest run src/__tests__/google-signin.test.ts
E2E_API_PORT=3301 E2E_CONTROL_PORT=3302 E2E_WEB_PORT=3300 pnpm --filter @crowdchess/api e2e:harness   # demo, then curl:
  POST /api/auth/google → POST /control/youtube/code {identity} → GET /api/auth/google/callback (same cookie jar) → /api/auth/me, /api/youtube/status
pnpm turbo build test && pnpm e2e
```
### Verified
- **Adapter (44 tests):** the consent URL has the identity scopes and the sign-in redirect, and the exchange uses the same redirect. The ID token is rejected for the wrong `aud`, wrong `iss`, expiry, a missing `sub`, or a malformed token.
- **API (8 tests):**
  - One consent asks for the account plus YouTube.
  - Sign-in sets the session cookie and connects the channel.
  - Signing in again with the same `sub` returns the same user, with the name updated; a different `sub` gets a different user.
  - Without a name, the user is named after the email.
  - A reused state, an unknown state, or one from another browser (no `cc_signin` cookie) is refused with no session cookie.
  - A bad code, or a consent without `openid`, is refused.
  - The query is validated, and the routes return 503 when Google isn't configured.
- **Demo against the harness:** the consent URL has the right scopes and redirect. The callback returns the user, and `/me` and `/api/youtube/status` (`connected: true`, the channel) answer with just the cookie.
- **Full run:** `pnpm turbo build test` passes 22/22 (API 202). `pnpm e2e` passes 19/19.
### Deviation from the plan
- **Sign-in state cookie:** the plan used only the Redis state. A state alone can't tell whose browser finishes the sign-in, so the `cc_signin` cookie was added against login CSRF.

## Task H8: Google sign-in in the web app
### Steps
- **API client and hooks:**
  - `apps/web/src/api/client.ts`: `googleSignIn()` and `googleSignInCallback(code, state)`, using the shared contract schemas.
  - `hooks/useApi.ts`: `useGoogleSignIn()` and `useGoogleSignInCallback()`. The callback hook stores the signed-in user and refetches everything else.
- **Home page** (`pages/HomePage.tsx`):
  - "Continue with Google" and the header's "Sign in" both start Google sign-in.
  - The browser is sent only to `https://accounts.google.com`; any other address is refused with a message.
  - A 503 shows "Google sign-in is not available on this server yet."
  - The development sign-in is a separate button, "Sign in without Google (development)", shown only when `DEV_LOGIN_ENABLED`.
- **Shared OAuth return component** (`pages/OAuthReturn.tsx`, new): the provider-return page logic. It exchanges the code once (safe under StrictMode) and handles cancel, incomplete address and refusal.
  - `OAuthCallbackPage` (YouTube) uses it, with the same texts as before.
  - The new `GoogleSignInCallbackPage` at `/oauth/google` uses it and lands on `/sessions`.
  - The spinner respects `prefers-reduced-motion`.
- **Redirects:** `lib/redirect.ts`, so tests can check redirects without jsdom navigating.
- **Docker:**
  - `Dockerfile.web`: `VITE_DEV_LOGIN` now defaults to `false`.
  - Compose passes `VITE_DEV_LOGIN=${VITE_DEV_LOGIN:-true}` for the `web` service and `true` for `web-e2e`.
- **E2E:**
  - `support.ts`: `approveGoogleConsent(page, { identity })` answers a consent that asks for `openid` as a sign-in by that Google account. The default is `E2E_GOOGLE_ACCOUNT`.
  - The existing specs click the development button. `'Sign in'` locators are now `exact`, since Playwright matches substrings.
  - New `signin.spec.ts`.
  - The harness raises its `auth` rate limit, because every browser test signs in from one address.
### Commands
```
cd apps/web && pnpm exec tsc --noEmit -p . && pnpm vitest run src/pages
pnpm --filter @crowdchess/e2e exec playwright test tests/signin.spec.ts tests/sessions.spec.ts tests/setup.spec.ts
pnpm turbo build test && pnpm e2e
docker compose up -d --build web                 # dev button in the bundle (1 file)
docker build -f Dockerfile.web -t crowdchess-web-prodcheck .   # default build: no dev button (0), Google sign-in present (1)
```
### Verified
- **Web unit tests (326):**
  - The home page redirects to Google, from both the main button and the header button.
  - It refuses a non-Google address.
  - The development button exists only when enabled and signs in without Google.
  - A 503 shows "not available".
  - The callback page exchanges the code once under StrictMode, stores the user and opens the sessions. It explains a cancel and an incomplete address, and shows the API's refusal reason.
  - The YouTube callback tests are unchanged and still pass.
- **E2E (22, 3 of them new):**
  - Google sign-in shows the account's name and the channel is already connected in setup.
  - A session is created; after signing out and back in, the same session is there.
  - A second Google account doesn't see the first one's sessions.
  - Cancelling on Google's page leaves you signed out, with a way back.
- **Full run:** `pnpm turbo build test` passes 22/22.
- **Docker:** the compose image has the development button. The default image has none and does have Google sign-in. `/oauth/google` is served by nginx.
### Learnings
- The first e2e run hit "Too many requests": the production `auth` limit (20/min) applies to the harness too, and every browser test signs in from 127.0.0.1. The harness now raises it, as `rest.test.ts` already does.

## Task H9: Lichess verification API
### Steps
- **`packages/adapters/lichess/src/oauth.ts` (new):**
  - `createPkce()` and `pkceChallenge(verifier)`, where the challenge is BASE64URL(SHA-256).
  - `LichessOAuth.authorizationUrl({ state, challenge, username? })` builds the consent URL with `response_type=code`, `client_id`, `redirect_uri`, `code_challenge_method=S256` and no scope.
  - `LichessOAuth.verifyAccount(code, verifier)` exchanges the code at `POST /api/token`, reads `GET /api/account` with that token, and always revokes it with `DELETE /api/token`. Errors never contain the code or the verifier.
- **Mock Lichess:**
  - `issueOAuthCode({ username, challenge, redirectUri })`.
  - `POST /api/token` checks the PKCE verifier against the challenge, plus the redirect URI and client id.
  - A user token answers `/api/account` and `DELETE /api/token`; anything else gets 403.
  - `revokedTokens` and `activeUserTokens` let tests check revocation.
- **`apps/api/src/lichess/lichess-verification.service.ts` (new):**
  - `start(userId)` stores `{ userId, verifier }` in Redis under a random state for 10 minutes. It returns the consent URL, with the current username as a hint.
  - `complete(userId, code, state)` consumes the state, which must be this user's. It verifies the account and refuses the bot's own account. It saves `lichessUserId` (lowercase), `lichessUsername` and `lichessVerifiedAt`, and audits `lichess.verified`.
  - A refusal from Lichess returns 400; Lichess being down returns 503. If `LICHESS_REDIRECT_URI` isn't set, the service is off (503).
- **Routes**, both guarded and on the `auth` rate limit: `POST /api/lichess/verify` and `GET /api/lichess/verify/callback`.
- **Contracts:** `LichessVerifyResponseSchema`, `LichessVerifyCallbackQuerySchema`.
- **Config:**
  - Compose and `.env.example` gain `LICHESS_REDIRECT_URI`, `GOOGLE_SIGNIN_REDIRECT_URI` and an optional `LICHESS_OAUTH_CLIENT_ID`.
  - The harness gains `LICHESS_REDIRECT_URI` and `POST /control/lichess/oauth-code`.
  - Both redirect URIs were added to the local `.env` (git-ignored, not secrets).
### Commands
```
cd packages/adapters/lichess && pnpm build && pnpm test
cd apps/api && pnpm build && pnpm vitest run src/__tests__/lichess-verification.test.ts
harness + curl: dev-login → POST /api/lichess/verify → POST /control/lichess/oauth-code {challenge from the URL} → GET /api/lichess/verify/callback → /api/auth/me
pnpm turbo build test && pnpm e2e
```
### Verified
- **Adapter (58 tests):** the PKCE challenge matches RFC 7636's example. The consent URL has the right parameters. Verification returns the account and revokes the token. A wrong verifier, a reused code or a different redirect is refused, and the code never appears in the error.
- **API (8 tests):**
  - PKCE is used and no scope is requested.
  - The verified account is stored and returned by `/me`.
  - No Lichess token stays active.
  - Verifying again sends the username hint, and can switch to another account.
  - A reused state, an unknown state, or another user's state is refused and audited.
  - A bad code changes nothing.
  - The bot's own account is refused.
  - Signing in is required, and the service is off without `LICHESS_REDIRECT_URI`.
- **Demo:** through the harness, `/me` showed `lichessUsername: "Demo_Streamer"`.
- **Full run:** `pnpm turbo build test` passes 22/22 (API 210). `pnpm e2e` passes 22/22.

## Task H10: Accept challenges only from the verified account
### Steps
- **Sessions service** (`apps/api/src/sessions/sessions.service.ts`):
  - `create()` returns 409 "Verify your Lichess account first…" when the user has no verified Lichess account.
  - Otherwise it sets `settings.streamerLichessUsername` from the user. The value in the request is ignored.
  - `control()` on START from DRAFT writes the user's current verified account into the settings again, in case the streamer verified another account after creating.
- **Challenge matching:** `GameLoop.findSessionForChallenge` matches the challenger id exactly, case-insensitively, against the session's verified account. The fallback that gave a session with no username to anyone is gone.
- **Test and demo sign-ins:** every integration-test sign-in helper and every demo script now uses dev-login with `lichessUsername` (`streamer`, which is the mock's default challenger; `magnus_c` in setup-demo). The Lichess-verification tests keep unverified users on purpose.
### Commands
```
cd apps/api && pnpm build && pnpm vitest run
pnpm vitest run src/__tests__/rest.test.ts src/__tests__/game-loop.test.ts -t "verified|no username|Lichess account first"
git stash push apps/api/src/sessions/sessions.service.ts apps/api/src/orchestrator/game-loop.ts && (same) && git stash pop   # against the old code
pnpm --filter @crowdchess/api demo:game
```
### Verified
- **New tests (4):**
  - An unverified user gets 409.
  - A username sent by the client is replaced by the verified one.
  - A challenge from the username the request claimed is declined, while the verified account's challenge starts the game.
  - A legacy session with no username is no longer given to a random challenger.
  - START uses the account verified most recently.
- **Regression check:** all 4 fail against the old code.
- **API (214 tests):** all pass. `demo:game` plays through to COMPLETED.
- **E2E:** run together with H11, because the browser can't create sessions until the wizard can verify Lichess. That's why H10 was committed only after H11 passed.

## Task H11: Lichess verification in the setup wizard
### Steps
- **API client and hooks:** `lichessVerify()` and `lichessVerifyCallback()`, with `useLichessVerify()` and `useLichessVerifyCallback()`. The callback hook updates the cached user.
- **Callback page:** `LichessVerifyCallbackPage` at `/oauth/lichess` uses the shared `OAuthReturn` and goes back to `/setup`.
- **Connect step** (`setup/ConnectStep.tsx`), new "Lichess account" card:
  - Unverified: "Verify with Lichess". The browser is only ever sent to `https://lichess.org`; anything else is refused with a message.
  - Verified: the account name and "Verify a different account".
  - A 503 shows "not set up on this server".
  - Verifying happens first in step 1, because the redirect resets the wizard. The YouTube connection is kept on the server.
  - "Continue to configure" stays disabled until Lichess is verified and a stream is chosen. The reason is shown and linked with `aria-describedby`.
  - "Continue without a stream" is blocked with an alert until Lichess is verified.
- **Configure step:** the username input and its client-side checks are replaced by the verified account, shown read-only. Submitting without one shows a message.
- **E2E:**
  - The harness sets `LICHESS_OAUTH_URL=https://lichess.org/oauth`, so the consent page is the real address, which the tests intercept as they do Google's. The token exchange still goes to the mock.
  - `support.ts`: `approveLichessConsent()` and `verifyLichess()`. `setUpSession` verifies Lichess first.
  - Two new specs: a stranger's challenge is declined while the verified account's starts the game; setup won't go on before verification and says why.
### Commands
```
cd apps/web && pnpm exec tsc --noEmit -p . && pnpm vitest run
pnpm e2e
pnpm turbo build test
```
### Verified
- **Web (332 tests):**
  - The card's unverified and verified states.
  - Redirects go only to Lichess, and anything else is refused.
  - Continue and skip are gated with visible reasons.
  - 503 shows a message.
  - The configure step shows the verified account and refuses to go on without one.
  - The callback page exchanges the code once, stores the account, explains a cancel and shows the API's reason for a refusal.
  - The full setup flow passes with a verified user.
- **E2E:** `pnpm e2e` passes 24/24. All modes and the reliability specs now go through Lichess verification.
- **Full run:** `pnpm turbo build test` passes 22/22.
### Learnings
- One scripted edit to `setUpSession` silently didn't apply (a blank line in the original text). The e2e failures were timeouts with no failing step named. The Playwright trace's action list showed the step had never run. Check scripted edits with grep afterwards.

## Task H12: Docs, spec and full verification
### Steps
- **`README.md`:**
  - New "Sign-in and accounts" section: Google sign-in with combined YouTube consent, Lichess verification, and one-time setup (Google client with both redirect URIs, Lichess redirect URI, bot token).
  - The Brand Account limitation.
  - Production behaviour: required settings, `Secure` cookie (so HTTPS is needed), no development sign-in.
  - The environment table gains `GOOGLE_SIGNIN_REDIRECT_URI`, `LICHESS_REDIRECT_URI`, `LICHESS_OAUTH_CLIENT_ID`/`LICHESS_OAUTH_URL`, `ALLOW_DEV_LOGIN` and `TRUST_PROXY`, and marks what production requires.
  - Demo guide and security summary updated.
- **`docs/ARCHITECTURE.md`:** the sign-in and verification flow, and the route table.
- **`docs/DEV_TEST_PLAN.md`:** the new redirect URIs, signing in with Google, verifying Lichess, and a rate-limit check that no longer uses dev-login.
- **`PLAN.md`:** the stack lines now name Tailwind v4 with neobrutalism (Base UI), noting that Ant Design was the original plan. The historical task write-ups are left as they were.
- **Stale comments:** fixed in `apps/web/src/test/setup.ts` and `styles/neo.css` (Ant Design) and in `Dockerfile.web` (in H8).
- **`.kiro/specs/crowdchess/`:**
  - `requirements.md` corrects Requirement 23, which was marked Done before it was built, and rewrites its criteria to match the code.
  - Requirement 28.1 lists the production-required settings. The introduction notes that 28.2 has only been exercised against mocks.
  - New Requirement 29 (Lichess verification) and Requirement 30 (operational hardening).
  - `design.md` updated to match. `tasks.md` gains tasks 11–14, all done; the dependency graph lists the last task.
### Commands
```
pnpm turbo build test --force
pnpm e2e
docker compose up -d --build && docker compose ps && curl http://127.0.0.1:3000/api/health
docker compose --profile e2e up -d --build e2e-harness web-e2e && E2E_EXTERNAL=1 pnpm e2e
```
### Verified
- **Full run:** `pnpm turbo build test --force` passes 22/22 with no cache. Tests: api 214, web 332, game-core 330, lichess 58, youtube 44, chess 49, modes 48, contracts 40, database 18, config 17.
- **E2E:** `pnpm e2e` passes 24/24 (Vite). `E2E_EXTERNAL=1 pnpm e2e` passes 24/24 against the containers through nginx.
- **Docker:** all four services are healthy, `/api/health` is ok, and `POST /api/auth/google` through nginx returns 200.
### Still manual (cannot be automated here)
- Create the Google OAuth client and consent screen, and register `<dashboard>/oauth/google` and `<dashboard>/oauth/youtube`.
- Sign in with a real Google account. Verify a real Lichess account. Play a game with real chat (docs/DEV_TEST_PLAN.md L1/L2).
- Put HTTPS in front of nginx for production. The session cookie is `Secure` there, so plain HTTP can't sign in.

## Follow-up: one sign-in, Continue with Google
The home page had three sign-in buttons: "Continue with Google", the header's "Sign in" (the same Google flow) and "Sign in without Google (development)". Now there is one call to action, the same in both places.
### Steps
- **Home page** (`apps/web/src/pages/HomePage.tsx`): the header button reads "Continue with Google" with the Google icon, like the main button, and both start Google sign-in. When signed in, the header says "Your sessions" and the page says "Start a session". The copy says that signing in also connects YouTube.
- **Development sign-in removed from the web app:**
  - Deleted `auth/dev-login.ts`, `useDevLogin` and `api.devLogin`.
  - Deleted `VITE_DEV_LOGIN` from `vite-env.d.ts`, `Dockerfile.web` and the compose build args.
  - The API route stays for the demo scripts and API tests. Compose defaults `ALLOW_DEV_LOGIN` to `false`, and so does `.env.example`. The e2e harness no longer enables it.
- **E2E:** `support.ts` gains `signInWithGoogle()` and `continueWithGoogle()`. `setUpSession` and every spec sign in with Google; the mock answers the consent. The separate "Connect YouTube" step is gone from setup, because sign-in connects the channel. The header button is exercised in `signin.spec.ts` and `sessions.spec.ts`.
- **Docs:** README, DEV_TEST_PLAN (two new troubleshooting rows: "not available" and `redirect_uri_mismatch`), ARCHITECTURE, and the compose comments.
### Verified
- **Web tests (329):** both buttons redirect to Google. No other sign-in button exists. A non-Google address is refused, and a 503 shows a message. When signed in, the page shows "Your sessions" and "Start a session".
- **E2E:** `pnpm e2e` passes 24/24, all through Google sign-in against the mock.
- **Full run:** `pnpm turbo build test` passes 22/22.
- **Docker:** rebuilt and healthy. The web bundle has no "without Google" text and does have "Continue with Google".

## Deployment setup: Lightsail, Caddy, password gate
For crowdchess.himanshusb.in on one Lightsail instance in Mumbai (2 GB plan, images built on the server with 2 GB of swap), with a shared password for the judges (user `mikhail_tal`).
### Steps
- **`docker-compose.prod.yml`** (new), layered on the base file:
  - Caddy (`caddy:2-alpine`) publishes ports 80 and 443 and nothing else; every other service's ports are reset to none.
  - The API runs with `NODE_ENV=production`, `TRUST_PROXY=2` and `ALLOW_DEV_LOGIN=false`.
  - Named volumes hold Caddy's certificates.
- **`infra/docker/Caddyfile`** (new): automatic HTTPS for `SITE_DOMAIN` and compression. `basic_auth` covers everything except `/ws`, which has its own checks (session cookie and Origin).
- **`.env.prod.example`** (new, committed). `.env.prod` is git-ignored, and `.dockerignore` already excluded `.env.*`.
- **`infra/deploy/prod.sh`** (new): runs Compose with both files and `--env-file .env.prod`.
- **`infra/deploy/backup.sh`** (new): nightly gzipped `pg_dump`, keeps 14.
- **Base compose:** `POSTGRES_PASSWORD` is configurable, defaulting to the old value so dev is unchanged. The network is no longer given a fixed name (`name: crowdchess` removed), so two stacks on one machine stay apart.
- **Docs:** `docs/DEPLOY.md` is the runbook: instance, static IP, firewall, Hostinger A record, swap, Docker, deploy key, `.env.prod`, Google redirect URIs and test users, first start, smoke test, operations, backups, teardown and troubleshooting. The README links to it.
### Verified
A local production run under a separate project name, with `SITE_DOMAIN=localhost` (Caddy's local CA), dummy secrets and a throwaway gate password:
- **Gate:** no password or a wrong one gets 401 on `/`, `/api/health` and `/oauth/google`. The right password gets 200.
- **HTTPS:** HTTP is redirected to HTTPS with 308.
- **Production API:** dev-login returns 404. Cookies are `HttpOnly; Secure; SameSite=Lax`, HSTS is set, and the migrations applied.
- **Network:** only Caddy publishes ports (80/443).
- **Client address:** with `TRUST_PROXY=2` the rate-limit key is the client's address (172.21.0.1, the host) and not Caddy's or nginx's.
- **WebSocket:**
  - In Chrome, with the password, the page loads with both Google buttons. A WebSocket from the page reaches the API and closes with 4401 (no session).
  - The same origin without a session closes 4401, 8 out of 8 times. Another origin closes 4403.
- **Backups:** the script kept the newest 2 of 3 with `BACKUP_KEEP=2`. After deleting every user and restoring the newest dump, all three users were back.
- **Example config:** `./infra/deploy/prod.sh config` validates against `.env.prod.example`.
- **Full run:** `pnpm turbo build test` passes 22/22, `pnpm e2e` passes 24/24, and the dev stack is back up with its data.
### Learnings
- **WebSocket behind the password:** with `basic_auth` on `/ws`, Chrome's WebSocket got 1006 (refused with 401): it did not resend the cached password on the upgrade. `/ws` is therefore exempt from the gate. It still requires a session cookie, which can only come from Google sign-in behind the gate, plus an allowed Origin.
- **Shared network name:** `networks: crowdchess: name: crowdchess` made the dev stack and the production check share one network. The name `api` then resolved to either stack's API, so the WebSocket randomly hit the dev API, whose `CORS_ORIGINS` differ, and got 4403. Removing the fixed name fixed it. Existing dev containers need one `docker compose up -d --force-recreate` to move to the new network.

## Follow-up: password gate as a sign-in page with a cookie
With Caddy's `basic_auth`, the browser asked for the password again and again: on requests that got a 401 without the saved credentials, and around redirects. Caddy also checked a bcrypt hash on every request, which is slow on a burstable CPU. Now visitors enter the username and password once on a page and get a cookie.
### Steps
- **`apps/api/src/gate/`** (new):
  - `GateService` is enabled when `GATE_PASSWORD` is set. Credentials are compared through fixed-length digests in constant time.
  - The cookie `cc_gate` holds `exp.signature`. The signature is an HMAC, with a key derived from `JWT_SECRET`, over the expiry and a fingerprint of user and password. It lasts 30 days, and changing the password invalidates every cookie.
  - `safeNext()` only allows same-site paths.
  - `GateController`:
    - `GET /gate` is a small HTML page with its own CSP and no scripts.
    - `POST /gate` takes a form, uses the `auth` rate limit (20/min per address) and audits `gate.failed`/`gate.passed`. On success it sets an HttpOnly, SameSite=Lax cookie (Secure in production) and redirects 303 to `next`.
    - `GET /api/gate/check` answers Caddy's `forward_auth`: 200 with a valid cookie, otherwise a 302 to `/gate?next=…` for page requests, or 401 for `/api/*` and non-GET. It returns 503 if no gate is configured (fail closed) and isn't rate-limited (new `@NoRateLimit()`).
- **Config:** `GATE_USER` and `GATE_PASSWORD`. A user is required when a password is set, and production needs 12+ characters.
- **Caddyfile:** `basic_auth` is replaced by `forward_auth` to `api:3001/api/gate/check` for everything except `/gate` and `/ws`.
- **nginx:** `location = /gate` goes to the API.
- **Production compose:** the API gets `GATE_USER` and `GATE_PASSWORD`; Caddy waits for the API to be healthy.
- **`.env.prod.example`:** `GATE_PASSWORD` (plaintext, like the other secrets) replaces `GATE_PASSWORD_HASH`.
- **Docs:** `docs/DEPLOY.md` updated. Also fixed a stale Ant Design comment in `security-headers.conf`.
### Verified
- **API tests (21) and config tests (18):**
  - The page, its CSP and escaping.
  - Right credentials give a cookie and a redirect to `next`. A wrong user, wrong password or empty fields get 401 and an audit entry.
  - Guessing is rate-limited.
  - The check: valid cookie → 200 for pages, API calls and the OAuth return page. No cookie → 302 to the gate with `next`, or 401 for API calls and POSTs. A tampered, extended, expired or foreign cookie is refused, and a password change ends old cookies.
  - The check isn't counted by the rate limiter. It returns 503 without a configured gate, and the cookie is Secure in production.
  - `safeNext` rejects other sites, `//`, backslashes and the gate itself.
- **Local production run** (Caddy on `localhost`):
  - **Without the cookie:** `/sessions?x=1` redirects 302 to `/gate?next=%2Fsessions%3Fx%3D1`, and `/api/health` returns 401.
  - **At the gate:** a wrong password gets 401. The right one gets a 303 back to `/sessions` and a Secure cookie expiring in 30 days.
  - **With the cookie:** `/`, `/api/health` and `/oauth/google` work. HTTP redirects to HTTPS.
- **Chrome:**
  - Opening `/sessions` lands on the gate. A wrong password shows the message, and the right one returns to `/sessions`.
  - 39 responses across navigation and a reload had **0** password prompts. The WebSocket reached the API (4401, no session).
  - A new browser lands on the gate.
- **Full run:** `pnpm turbo build test` passes 22/22 (API 235). `pnpm e2e` passes 24/24.

## Fix: the gate form refused with "Cross-site request refused" (403)
Reported from the server after entering the gate username and password.
### Cause
- **The block:** the API's CSRF check refuses a POST carrying the session cookie unless `Origin` (or `Referer`) is one of the site's own addresses.
- **The `Origin`:** the gate is a plain HTML form, and the site sends `Referrer-Policy: no-referrer`, so Chrome sends `Origin: null` with no `Referer` for the form post. `fetch()` calls are unaffected; they send the real origin.
- **Who it hit:** browsers that had signed in with Google before (they have `cc_session`). The earlier Chrome check used a fresh browser, where the CSRF check never runs.
### Fix
- `csrfProtection` lets `POST /gate` through. That route does nothing with the session: it only issues the gate cookie, and only for the right password, so a forged post gains nothing. Every other route keeps the check.
### Verified
- **New test:** a session cookie plus `Origin: null` on `POST /gate` returns 303 with the cookie, while `POST /api/sessions` with the same headers is still 403. Against the old code the test fails with "expected 403 to be 303".
- **Chrome** against a local production run with a session cookie already set: the form post's `Origin` header was `null`, and the gate let the browser through to *Your sessions*.
- **Full run:** `pnpm turbo build test` passes 22/22 (API 236). `pnpm e2e` passes 24/24.
