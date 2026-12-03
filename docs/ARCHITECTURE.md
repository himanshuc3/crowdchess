# CrowdChess architecture: HLD, LLD and a guide to reading the code

Companion docs: [NESTJS_FOR_EXPRESS_DEVS.md](./NESTJS_FOR_EXPRESS_DEVS.md) (how the backend framework works),
[DEV_TEST_PLAN.md](./DEV_TEST_PLAN.md) (keys, setup, functional tests), [ACCEPTANCE.md](./ACCEPTANCE.md)
(which test proves which acceptance criterion), [../STEPS_KIRO.md](../STEPS_KIRO.md) (build log with the
reasoning and bugs behind each task).

---

# Part 1. High-level design

## 1.1 What the system does

A streamer plays a normal game on Lichess against a dedicated **bot account**. When it is the bot's turn,
CrowdChess opens a **round**. Viewers type moves in the **YouTube live chat**. At the deadline a **mode**
(Democracy, Battle Royale or Chaos) picks one candidate move, and CrowdChess plays it through the Lichess
Bot API. A dashboard shows the board, the candidates, the countdown and the leaderboard in real time.

## 1.2 Context diagram

```
                 ┌────────────────────┐        ┌──────────────────────┐
  viewers ─chat─►│  YouTube Live Chat │        │   Lichess (Bot API)  │◄── streamer plays here
                 └─────────▲──────────┘        └──────▲──────┬────────┘
                    poll   │  OAuth                    │move  │ NDJSON streams
                           │                           │      │ (events, game state)
                 ┌─────────┴───────────────────────────┴──────▼────────┐
                 │                     CrowdChess API                   │
                 │   (NestJS)  game loop · rounds · modes · REST · WS   │
                 └───────▲──────────────┬───────────────┬───────────────┘
                         │ SQL          │ pub/sub,      │ REST + WebSocket
                 ┌───────┴──────┐  ┌────┴─────┐  ┌──────▼──────────────┐
                 │  PostgreSQL  │  │  Redis   │  │  Dashboard (React)  │ ◄── streamer / OBS
                 └──────────────┘  └──────────┘  └─────────────────────┘
```

## 1.3 Principles that shape everything

1. **Lichess is the source of truth** for the position. We never trust our own idea of the board over
   what Lichess says. Every incoming game event is *reconciled* against our records.
2. **Everything is safe to repeat.** After a crash, a reconnect or a duplicate event, running the same step
   again must not produce a second move. This is achieved with guarded database updates and a unique
   per-round move record (the *outbox*).
3. **Chat is untrusted input.** Parsed strictly, validated for legality, deduplicated, rate-limited,
   sanitised.
4. **Failing safe beats carrying on.** If the audience (YouTube) or the opponent (Lichess) is lost, the
   session *pauses* and waits for the streamer rather than letting the bot play alone.
5. **Pure logic is separate from I/O.** Chess rules, parsing and mode strategies are plain functions in
   packages; the API only wires them to the outside world. This is why most of it is testable without
   any server.

## 1.4 Main components

| Component | Responsibility | Where |
| --- | --- | --- |
| Dashboard | Sessions list, three-step setup wizard, live board/candidates/leaderboard, session controls | `apps/web` |
| API | REST for setup and control, WebSocket for live updates, auth/security | `apps/api` |
| Game loop | Follows the Lichess game, reconciles, runs rounds, sends the move | `apps/api/src/orchestrator` |
| Chat ingestion | Reads the YouTube chat during a round, turns messages into candidates | `apps/api/src/ingestion` |
| Domain core | Session state machine, rounds, outbox, parser, scoring | `packages/game-core` |
| Modes | Pick the winning move; score viewers | `packages/modes` |
| Adapters | Typed clients for Lichess and YouTube with reconnect/backoff, plus mock servers | `packages/adapters/*` |
| Contracts | Zod schemas for every API body, WebSocket event and setting | `packages/contracts` |
| PostgreSQL | Durable state (sessions, games, rounds, candidates, outbox, scores, audit) | `packages/database` |
| Redis | Pub/sub between API workers, round deadline timers, dedup cache, rate limits, OAuth state | used by `apps/api` |

## 1.5 Key flows

### A. Setting up a session
1. Streamer signs in with Google: `POST /api/auth/google` stores a one-time `state` in Redis and in an
   HttpOnly `cc_signin` cookie, and returns a consent URL for `openid email profile` plus
   `youtube.readonly`. Google redirects to `/oauth/google?code&state`; the page calls
   `GET /api/auth/google/callback`, which requires the state to match the cookie (no login CSRF),
   exchanges the code, reads the ID token (`iss`, `aud`, `exp` checked), finds or creates the user by
   Google `sub`, stores the **encrypted** YouTube refresh token, and sets the session cookie.
   (The demo scripts and API tests use `POST /api/auth/dev-login` when `ALLOW_DEV_LOGIN=true`; the web
   app has no other sign-in than Google.)
2. *Verify with Lichess*: `POST /api/lichess/verify` stores `{ userId, PKCE verifier }` under a one-time
   state and returns Lichess's consent URL. Lichess redirects to `/oauth/lichess?code&state`; the API
   exchanges the code, reads the account, revokes the token and records `lichessUserId`/`lichessUsername`
   on the user. Sessions cannot be created or started without it, and the bot accepts a challenge only
   from that account. (*Connect YouTube* on the setup page reconnects a channel with the YouTube-only
   consent, `/oauth/youtube`.)
3. Streamer picks a live/upcoming broadcast that has a chat, chooses a mode and settings, and creates the
   session (`DRAFT`), then presses Start.

### B. One audience round (the heart of the product)
```
Streamer moves on Lichess ──► game stream event ──► reconcile()
   position stored; session → AUDIENCE_TURN; round opened (OPEN, deadline timer)
Viewers type "Nf6" ──► parser ──► legality check ──► MoveCandidate row (one live proposal per viewer)
                                       └─► round.updated pushed to dashboards (throttled)
Deadline ──► settleDeadline (grace period if nobody proposed) ──► round CLOSED
   ──► strategy picks a candidate ──► round SUBMITTING, MoveCommand (outbox) PENDING
   ──► submit to Lichess ──► command SENT
Lichess game stream shows the new position ──► reconcile() ──► round CONFIRMED, command CONFIRMED,
   points awarded (Battle Royale), move.confirmed + game.state pushed, session → STREAMER_TURN
```
The move is only "done" when **Lichess says so**; sending is not confirmation.

### C. Failure handling (what each outage does)
| Failure | Behaviour |
| --- | --- |
| Lichess stream drops | adapter reconnects with backoff; each reconnect starts with a full game state, so `reconcile` resyncs |
| Lichess stays down | session **pauses**; the stream is reopened every few seconds; streamer resumes |
| Move send fails (network) | stays `PENDING` in the outbox and is retried; a refusal after the move already landed is recognised and ignored |
| Lichess refuses a move | round skipped, audience asked again (new *attempt*); after 3 refusals the session **fails** for a human |
| API restarts | on boot, active games are re-attached; `reconcile` finishes whatever was in flight, once |
| YouTube chat lost | session **pauses**; *Resume* is refused until the chat can be re-attached |
| Broadcast ends | session **stops** and the Lichess game is ended |

## 1.6 Deployment view

```
 browser ──► nginx (web) ──┬─ static dashboard files
                            ├─ /api/*  ──► API container ──► PostgreSQL, Redis
                            └─ /ws     ──► API container (WebSocket upgrade)
```
The browser sees one origin, so the session cookie works for REST and WebSocket and CORS is not needed in
production. The API runs migrations on start. See the README for `docker compose` usage.

## 1.7 Scaling and known limits
- State lives in PostgreSQL/Redis, and dashboard events fan out through Redis pub/sub, so several API
  workers can serve REST/WebSocket. **The game loop assumes one process owns each game's stream**; there is
  no leader election yet.
- Sign-in is a development stub; there is no real streamer identity provider.
- Real Lichess/YouTube behaviour has only been exercised through mocks that follow the documented APIs.

---

# Part 2. Low-level design

## 2.1 Data model (`packages/database/prisma/schema.prisma`)

```
User ──< YoutubeConnection   (encryptedRefreshToken, channelId, status)
User ──< Session ──< SessionTransition      (audit of every state change, with reason)
              └──< Game ──< GameEvent       (raw log of Lichess snapshots)
                      ├──< Round ──< MoveCandidate   (one row per viewer proposal; valid=false when retired)
                      │       ├──< ChatEvent         (every chat message we looked at, with outcome)
                      │       └──1 MoveCommand       (outbox: unique per round)
Session ──< Score  (primary key (sessionId, viewerId), points: the Battle Royale leaderboard)
```
Important constraints:
- `Round`: unique `(gameId, ply, attempt)`. One round per ply; a new *attempt* exists only after Lichess
  refused the previous attempt's move.
- `MoveCommand.roundId` unique: a round can never produce two commands, so never two moves.
- `MoveCandidate`: unique `(roundId, viewerId, canonicalUci)`; sending a new move retires the viewer's old
  row (`valid=false`). **Votes do not exist**: the number of distinct viewers proposing a move *is* its
  support.
- `ChatEvent`: unique on `platformMessageId` (the YouTube message id), which makes processing idempotent.

## 2.2 Session state machine (`packages/game-core/src/session/machine.ts`)

```
DRAFT ─START→ CONNECTING_YOUTUBE ─YOUTUBE_CONNECTED→ WAITING_FOR_LICHESS_CHALLENGE ─CHALLENGE_ACCEPTED→ GAME_READY
GAME_READY ─GAME_STARTED→ STREAMER_TURN ─STREAMER_MOVED→ AUDIENCE_TURN ─MOVE_SELECTED→ MOVE_SUBMITTING
MOVE_SUBMITTING ─MOVE_CONFIRMED→ STREAMER_TURN          └─MOVE_REJECTED→ AUDIENCE_TURN (reopen)
any live state ─PAUSE→ PAUSED(pausedFrom) ─RESUME→ back          any ─ABORT→ ABORTED   ─FAIL→ FAILED
in game ─GAME_ENDED→ COMPLETED
```
- `checkTransition()` is a pure function; `SessionStateService` applies it with an optimistic guarded
  `UPDATE` (so two writers can't both transition) and records a `SessionTransition`.
- `eventsToReach(from, to)` finds the path of events to a target status. The game loop uses it to *drive*
  the machine to wherever Lichess says we should be, from any state.

## 2.3 Round lifecycle (`packages/game-core/src/game/manager.ts`)

`OPEN → CLOSED → SUBMITTING → CONFIRMED`, with `EXPIRED` and `SKIPPED` as exits. Every change is
`UPDATE … WHERE id = ? AND status = <expected>`; if the count is 0 someone else already moved it, and the
call returns the current truth instead of failing (idempotent).

- `openRound` opens the round for the current ply (or returns the existing open one).
- `settleDeadline(roundId, grace)` closes the round, or extends it once if nobody has proposed (grace period).
- `selectMove(roundId, strategy)` runs the strategy over the live candidates, re-checks legality against the
  game position, and moves the round to `SUBMITTING`.
- `syncPosition(gameId, fen)` is called with Lichess's position: it confirms a `SUBMITTING` round whose move
  appears, or skips a round the position has moved away from.
- Round deadlines are timers behind a `RoundTimer` interface; production uses `RedisRoundTimer`
  (a key with expiry), tests use an in-memory or manual one. **A timer only closes the round**; the game
  loop decides what happens next after re-checking game state, so a stale timer after a restart is harmless.

## 2.4 The game loop (`apps/api/src/orchestrator/game-loop.ts`)

One `GameRun` per active game with a serial promise queue (`enqueue`), so work for a game never overlaps.

```
followGame(run):   for each event of adapter.streamGame()  →  enqueue(onGameEvent)
                   on stream failure: FAIL (auth/not found) or PAUSE + retry
onGameEvent:       keep last snapshot → reconcile(run, snapshot)

reconcile(snapshot):
  load session (stop if ended) → ensureGame (learn bot colour) → log GameEvent
  finished?  → skip open round, mark game, GAME_ENDED, stop
  syncPosition → confirm/skip rounds → publish game.state
  confirmed? → outbox CONFIRMED, publish move.confirmed, scoreRound (Battle Royale)
  paused?    → stop here (keep recording, do not act)
  drive session to STREAMER_TURN / AUDIENCE_TURN / MOVE_SUBMITTING
  bot's turn → playBotTurn

playBotTurn:       get-or-open round → (live chat? wait for deadline) → settle → close
                   → ensureCandidate (no proposals: bot's own legal move, or ABORT per setting)
                   → selectMove → outbox.enqueue → dispatch
dispatch:          adapter.submitMove; success → SENT; refusal → FAILED + skip round (+MOVE_REJECTED,
                   or FAIL after 3); network error → stay PENDING, retry timer
```
Every step starts by reading current state, so `reconcile` can be called at any time, any number of times.

Other entry points: `onSessionStarted` (attach YouTube chat), `onSessionPaused`, `onSessionEnded`
(release streams, end the Lichess game), `resume`, `onChatLost` (pause/abort), `recover` (on boot).

## 2.5 Chat ingestion (`apps/api/src/ingestion`, `packages/game-core/src/ingestion`)

```
YouTube poll (adapter streamChat: interval from API, backoff, quota awareness)
  → ChatIngestionService.handle(message)
       round open?  no → drop
       Redis flood limits (per session, per viewer) → drop + audit (once per 30s)
       ChatCommandParser: length cap, optional prefix (!move, /m, play), SAN or UCI,
                          legal in the round's FEN, in-memory per-viewer rate limit  → ok | rejection
       CandidatePipeline.processSubmission: message-id dedup (Redis cache + unique column),
                          one live proposal per viewer, per-round candidate cap
  → mark round dirty → throttled round.updated event
```
If the chat stream gives up, the service reports it (`onGaveUp`) and the game loop pauses or aborts.

## 2.6 Modes (`packages/modes`)

A mode is `GameModeStrategy.select({candidates, fen, ply, roundId}) → {selected, canonicalUci, reason}`.

| Mode | Selection | Notes |
| --- | --- | --- |
| Democracy | most distinct viewers; tie → RANDOM or DETERMINISTIC (setting) | |
| Battle Royale | same as Democracy | +10 to each viewer whose live proposal is the confirmed move; ranks tie-share (1,2,2,4); `ScoreService.awardRound` is idempotent (advisory lock + `scored` flag) |
| Chaos | random among candidates, uniform or weighted (capped at 3× so one popular move cannot dominate) | odds shown on the dashboard |

`createStrategy(mode, settings)` is the factory; a new mode is a new file plus one registration.

## 2.7 Adapters

- **Lichess** (`packages/adapters/lichess`): `LichessClient` (HTTP: account, accept/decline challenge, move,
  resign, abort; retry with backoff on 429/5xx) and `LichessGameAdapter` implementing the `GameAdapter`
  interface. Streams are NDJSON (`ndjson.ts`); `reconnecting()` re-opens a dropped stream with backoff and
  every reconnect begins with a fresh `gameFull`, which is why reconciliation works. `MockLichess`
  (`/testing`) is a real HTTP server with the same endpoints plus test controls (`failNext`, `dropStreams`,
  `playStreamerMove`).
- **YouTube** (`packages/adapters/youtube`): `YoutubeOAuth` (consent URL, code exchange, refresh),
  `YoutubeClient` (channel, broadcasts, chat page), `streamChat` (polling loop with dedup, backoff,
  permanent-vs-transient error classes). `MockYoutube` mirrors Google's endpoints.

## 2.8 Realtime path

`SessionStateService`/`GameManager`/the game loop call `EventBus.publish(event)` → validated against the
`WSEvent` contract → Redis `PUBLISH` → **every** worker (including the publisher) receives it and
`RealtimeGateway` forwards it to the WebSocket clients subscribed to that session. Auth: the session
cookie only; missing or wrong cookie → close code `4401`; an `Origin` not in `CORS_ORIGINS` → close
code `4403`. Events: `session.updated`, `round.opened`, `round.extended`,
`round.updated`, `round.closed`, `game.state`, `move.confirmed`, `leaderboard.updated`.

## 2.9 Frontend (`apps/web/src`)

- `setup/` is a three-step wizard (connect stream, configure, review and start). The pages are in `pages/`, the UI is built from the neobrutalism components in `components/ui` and themed in `styles/neo.css`.
- `dashboard/DashboardStore.tsx` is the central store. On every WebSocket open it fetches
  `GET /api/sessions/:id`, buffers WebSocket events from the instant it opened, then replays the buffer
  over the REST answer (using `fenAtOpen` to void events for a stale round). This guarantees no missed or
  doubled updates across reconnects. `state.ts` is the pure reducer.
- `api/client.ts` validates every response with the shared Zod schemas; `api/socket.ts` is a reconnecting
  WebSocket with backoff; TanStack Query handles REST caching.
- The board is `react-chessboard` (read-only) inside an error boundary.

## 2.10 REST API

| Method and path | Purpose |
| --- | --- |
| `POST /api/auth/google`, `GET /api/auth/google/callback` | Google sign-in (connects YouTube too) |
| `POST /api/auth/dev-login`, `GET /api/auth/me` | development sign-in (`ALLOW_DEV_LOGIN=true`, never in production); current user |
| `POST /api/lichess/verify`, `GET /api/lichess/verify/callback` | prove the streamer's Lichess account (OAuth PKCE) |
| `GET /api/youtube/status`, `POST /api/youtube/connect`, `GET /api/youtube/callback`, `GET /api/youtube/broadcasts` | OAuth and broadcast listing |
| `POST /api/sessions`, `GET /api/sessions`, `GET /api/sessions/:id` | create, list, live detail (resync snapshot) |
| `POST /api/sessions/:id/start \| pause \| resume \| stop`, `DELETE /api/sessions/:id` | controls |
| `GET /api/health` | Postgres + Redis check |
| `WS /ws` | subscribe to a session's events |

Bodies and responses are Zod schemas in `packages/contracts`, used by the server (validation pipe) and the
web client alike.

## 2.11 Security layers (`apps/api/src/security`)

| Concern | Mechanism |
| --- | --- |
| Authentication | signed JWT (Bearer header or HttpOnly SameSite=Lax cookie) |
| Authorisation | every session lookup is scoped to the owner; others get 404 |
| CSRF | state-changing cookie-authenticated requests must come from an allowed `Origin` |
| Rate limits | Redis sliding window (atomic Lua script): per user/IP on HTTP policies, per viewer/session on chat |
| Secrets at rest | refresh tokens: AES-256-GCM envelope (random data key per value, wrapped by the HKDF-derived master key) |
| OAuth | single-use `state` bound to the user, 10-minute TTL |
| Input | Zod on every body, strict chat parser, display names stripped of control/bidi characters, JSON body limit |
| Output | no echo of submitted values in validation errors; no stack traces; security headers |
| Logging | credentials redacted, query strings never logged, structured `audit …` lines for security events |

## 2.12 Testing strategy

| Layer | Tool | Where |
| --- | --- | --- |
| Pure logic, properties | Vitest, fast-check | `packages/*/src/__tests__` (e.g. "Chaos always picks a legal move") |
| Domain with a real DB | Vitest + PostgreSQL (isolated schema per package) | `game-core`, `database` |
| API as a whole | Vitest + supertest + real Redis/Postgres + mocks | `apps/api/src/__tests__` (each test boots a full Nest app on a random port) |
| Frontend | Vitest + Testing Library (jsdom) | `apps/web/src/**/*.test.tsx` |
| Whole product | Playwright in real Chrome, API + mocks via the harness | `apps/e2e` |

---

# Part 3. How to go through the repository

## 3.1 Directory map

```
apps/
  api/src/
    main.ts, create-app.ts, app.module.ts   boot, middleware, module wiring
    orchestrator/    game-loop.ts (the core), orchestrator.service.ts (Nest wrapper), hardcoded-bot.ts
    ingestion/       chat-ingestion.service.ts, redis-dedup-cache.ts
    sessions/        controller + service for /api/sessions
    youtube/         controller + service for OAuth and broadcasts
    auth/            token signing, guard, session cookie, dev-login
    gateway/         the /ws WebSocket
    events/          Redis pub/sub EventBus
    game/            module that provides game-core classes to Nest (+ RedisRoundTimer)
    security/        rate limit, CSRF, headers, audit, token cipher, sanitiser
    redis/, prisma/, config/, health/, common/   infrastructure
    __tests__/       integration tests
  api/scripts/       demos and the e2e harness
  web/src/           setup/ dashboard/ api/ hooks/ pages/ components/ theme/
  e2e/tests/         Playwright specs and helpers
packages/            chess, contracts, modes, game-core, database, config, adapters/{lichess,youtube}
infra/docker/, Dockerfile.api, Dockerfile.web, docker-compose.yml
docs/                this file, test plan, acceptance map, NestJS primer
PLAN.md, STEPS_KIRO.md, CrowdChess_Product_and_Technical_Design_v1.md
```

## 3.2 Suggested reading order (about 2 hours)

1. **Vocabulary (15 min):** `packages/contracts/src/models/index.ts`, then skim `packages/database/prisma/schema.prisma`.
2. **The rules (20 min):** `packages/chess/src`, then `packages/game-core/src/ingestion/parser.ts`.
3. **The state machine (15 min):** `packages/game-core/src/session/machine.ts` and its test (the test reads like a spec).
4. **Rounds (25 min):** `packages/game-core/src/game/manager.ts`, `outbox.ts`, `packages/modes/src/*.ts`.
5. **The loop (30 min):** `apps/api/src/orchestrator/game-loop.ts` top to bottom, following section 2.4.
6. **The Nest skin (15 min):** read [NESTJS_FOR_EXPRESS_DEVS.md](./NESTJS_FOR_EXPRESS_DEVS.md), then `app.module.ts`, `sessions.controller.ts`, `orchestrator.service.ts`.
7. **Adapters (20 min):** `packages/adapters/lichess/src/adapter.ts` (`reconnecting`), `packages/adapters/youtube/src/chat.ts`.
8. **Frontend (20 min):** `dashboard/state.ts`, `DashboardStore.tsx`, `LiveDashboard.tsx`.
9. **Prove it (any time):** run `pnpm e2e:demo` and watch the story from Part 1 happen.

## 3.3 "Where is…?" cheat sheet

| Question | Look at |
| --- | --- |
| How is a chat message turned into a move? | `parser.ts` → `pipeline.ts` |
| Why can't the bot play twice? | `MoveCommand` unique `roundId`; `outbox.ts`; `dispatch()` in the game loop |
| What happens at the deadline? | `playBotTurn`, `settleDeadline`, `onRoundDeadline` |
| How is the winner chosen? | `packages/modes/src/democracy.ts` (`createStrategy` in `index.ts`) |
| How do points work? | `battle-royale.ts`, `game-core/src/game/scores.ts` |
| What happens when Lichess disconnects? | `adapter.ts` `reconnecting`, `followGame` |
| How does the dashboard stay consistent? | `DashboardStore.tsx`, `state.ts` |
| How are tokens protected? | `security/token-cipher.ts`, `youtube.service.ts` |
| How do I add a mode? | new strategy file in `packages/modes`, register in `createStrategy`, add to `GameModeSchema`, add UI option in `setup/config.ts` |
| How do I add an API route? | contracts schema → controller method → service method → client function |

## 3.4 Conventions
- TypeScript strict; ESM everywhere (imports end in `.js`).
- Workspace packages export TypeScript source; the API runs through SWC (`@swc-node/register`), tests through `unplugin-swc` (SWC is needed because Nest relies on decorator metadata that esbuild does not emit).
- Time and randomness are injected (`now`, `random`) wherever tests need to control them.
- Errors that mean "the caller did something impossible" are typed domain errors (`RoundConflictError` …); a filter maps them to 404/409.
- Each task's reasoning, commands and debugging are in `STEPS_KIRO.md`: when code looks odd, search there first.
