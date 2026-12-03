# Design Document

## Overview

This is a **documentation-only** design document. It describes the architecture of the CrowdChess system **as it already exists** in the repository (`apps/`, `packages/`, `docs/`), derived from `README.md`, `PLAN.md`, `docs/ARCHITECTURE.md`, `docs/ACCEPTANCE.md`, and `requirements.md`. No implementation, refactor, or code change is requested or should be performed as a result of this document. All requirements in `requirements.md` are marked **Done**, and this document reflects that.

CrowdChess turns a livestream audience into an active chess opponent. A streamer plays White on Lichess against a dedicated CrowdChess bot account that plays Black. Viewers propose moves in YouTube Live Chat. The backend parses and validates proposals, runs one of three pluggable game-mode strategies (Democracy, Battle Royale, Chaos) to select a move, submits it through the Lichess Bot API, and reconciles the resulting game state. A React dashboard mirrors the board, candidates, and session controls in real time via REST and WebSocket.

**Frontend stack (Requirement 22):** The Dashboard uses Tailwind v4 with neobrutalism UI components built on Base UI. Ant Design is not used. README.md, PLAN.md, and `apps/web` agree on this stack.

## Architecture

### Context diagram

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

### Guiding principles

1. **Lichess is the source of truth** for the position. Every incoming game event is reconciled against local records; local state never overrides what Lichess reports.
2. **Everything is safe to repeat.** A crash, reconnect, or duplicate event must never produce a second bot move. This is enforced with guarded, conditional database updates and a one-row-per-round outbox (`MoveCommand`).
3. **Chat is untrusted input.** It is parsed strictly, legality-checked, deduplicated, rate-limited, and sanitized before it can influence the game.
4. **Failing safe beats carrying on.** If YouTube (the audience) or Lichess (the opponent) becomes unavailable, the session pauses and waits for the streamer rather than letting the bot act alone.
5. **Pure logic is separate from I/O.** Chess rules, chat parsing, and mode strategies are plain functions in packages; the API only wires them to the outside world, which is why most of the logic is unit-testable without a server.

### Component responsibilities

| Component | Responsibility | Where |
| --- | --- | --- |
| Dashboard | Setup wizard, live board/candidates/leaderboard, session controls | `apps/web` (Tailwind v4 + neobrutalism UI components on Base UI) |
| API | REST for setup/control, WebSocket for live updates, auth/security | `apps/api` (NestJS) |
| Game loop (orchestrator) | Follows the Lichess game stream, reconciles state, runs rounds, dispatches moves | `apps/api/src/orchestrator` |
| Chat ingestion | Reads YouTube chat during a round, turns messages into candidates | `apps/api/src/ingestion` |
| Domain core | Session state machine, round lifecycle, outbox, chat parser, scoring | `packages/game-core` |
| Modes | Select the winning move for a round; score viewers | `packages/modes` |
| Adapters | Typed clients for Lichess and YouTube, with reconnect/backoff, and mock servers for tests | `packages/adapters/lichess`, `packages/adapters/youtube` |
| Contracts | Zod schemas for every REST body/response, WebSocket event, and setting | `packages/contracts` |
| Chess rules | chess.js wrapper: SAN/UCI parsing, normalization, legality, game-state checks | `packages/chess` |
| Database | Prisma schema and client; durable state | `packages/database` |
| Config | Environment loading and Zod validation | `packages/config` |
| PostgreSQL | Durable state: sessions, games, rounds, candidates, outbox, scores, audit | — |
| Redis | Pub/sub fan-out across API workers, round-deadline timers, dedup cache, rate limits, OAuth state | — |

### Deployment view

```
 browser ──► nginx (web) ──┬─ static dashboard files
                            ├─ /api/*  ──► API container ──► PostgreSQL, Redis
                            └─ /ws     ──► API container (WebSocket upgrade)
```

One browser-visible origin means the session cookie works for both REST and WebSocket, and CORS is not needed in production (`Dockerfile.api`, `Dockerfile.web`, `docker-compose.yml`). The API applies pending database migrations on every start.

### Scaling and known limits

- Durable state lives in PostgreSQL/Redis and dashboard events fan out through Redis pub/sub, so multiple API workers can serve REST and WebSocket traffic concurrently.
- The game loop currently assumes a single process owns each game's Lichess stream; there is no leader election across workers yet.
- Streamers sign in with Google; one consent also connects their YouTube channel. The user is keyed by Google `sub`. The development sign-in exists only with `ALLOW_DEV_LOGIN=true` outside production (Requirement 23).
- Streamers prove their Lichess account with Lichess OAuth (PKCE); the token is revoked at once and never stored. Sessions need a verified account, and the bot accepts a challenge only from it (Requirement 29).
- Lichess/YouTube integration is exercised against mock servers that follow the documented public APIs (`Mock_Harness`). The real-service run in `docs/DEV_TEST_PLAN.md` is a manual step (Requirement 28.2).
- Behind a proxy `TRUST_PROXY` gives rate limits the real client address; the WebSocket accepts the cookie only and checks `Origin`; after a restart chat is reattached before games are followed; failed move sends back off and then pause the session (Requirement 30).

## Components and Interfaces

### Session state machine (`packages/game-core/src/session/machine.ts`)

Pure transition function plus a service that applies it with an optimistic, guarded `UPDATE` (so two writers cannot both apply a transition) and records a `SessionTransition` audit row.

```
DRAFT ─START→ CONNECTING_YOUTUBE ─YOUTUBE_CONNECTED→ WAITING_FOR_LICHESS_CHALLENGE
  ─CHALLENGE_ACCEPTED→ GAME_READY ─GAME_STARTED→ STREAMER_TURN
STREAMER_TURN ─STREAMER_MOVED→ AUDIENCE_TURN ─MOVE_SELECTED→ MOVE_SUBMITTING
MOVE_SUBMITTING ─MOVE_CONFIRMED→ STREAMER_TURN
MOVE_SUBMITTING ─MOVE_REJECTED→ AUDIENCE_TURN   (reopens the round as a new attempt)
any live state ─PAUSE→ PAUSED(pausedFrom) ─RESUME→ (back to pausedFrom)
any non-terminal state ─ABORT→ ABORTED
any non-terminal state ─FAIL→ FAILED
in game ─GAME_ENDED→ COMPLETED
```

`checkTransition(state, event)` is a pure function consulting a fixed transition table; it is the single source of truth for which (state, event) pairs are legal. `eventsToReach(from, to)` finds the path of events needed to drive the machine toward a target status, used by the game loop to resynchronize after reconnects or restarts.

### Round lifecycle (`packages/game-core/src/game/manager.ts`)

States: `OPEN → CLOSED → SUBMITTING → CONFIRMED`, with `EXPIRED` and `SKIPPED` as additional exits. Every transition is a conditional `UPDATE … WHERE id = ? AND status = <expected>`; if zero rows match, another caller already moved it, and the function returns the current truth instead of erroring — this is what makes round operations idempotent under races and retries.

- `openRound(gameId)` opens the round for the current ply, or returns the existing open one (at most one open round per game).
- `settleDeadline(roundId, grace)` closes the round, or extends it once by the grace period if it has zero candidates.
- `selectMove(roundId, strategy)` runs the configured `Mode_Strategy` over the live candidates, re-validates the chosen move's legality against the *current* FEN, and moves the round to `SUBMITTING`.
- `syncPosition(gameId, fen)` is driven by the Lichess-reported position: it confirms a `SUBMITTING` round whose move now appears on the board, or marks a round `SKIPPED` if the position has moved past it.
- Round deadlines are timers behind a `RoundTimer` interface (`RedisRoundTimer` in production; in-memory/manual in tests). A timer only *closes* the round; the game loop decides what happens next after re-reading game state, so a stale timer firing after a restart is harmless.

### The game loop / orchestrator (`apps/api/src/orchestrator/game-loop.ts`)

One `GameRun` per active game, backed by a serial promise queue (`enqueue`) so work for a given game is never processed concurrently with itself.

```
followGame(run):  for each event from adapter.streamGame() → enqueue(onGameEvent)
                  on stream failure: FAIL (auth/not-found) or PAUSE + retry (transient)

onGameEvent:      keep latest snapshot → reconcile(run, snapshot)

reconcile(snapshot):
  load session (stop if already ended) → ensure Game row (learn bot colour) → append GameEvent
  finished?  → skip any open round, record game result, session → COMPLETED, stop
  syncPosition → confirm/skip rounds accordingly → publish game.state
  confirmed? → outbox row → CONFIRMED, publish move.confirmed, score the round (Battle Royale)
  paused?    → stop here (still records events, takes no action)
  drive session toward STREAMER_TURN / AUDIENCE_TURN / MOVE_SUBMITTING as appropriate
  bot's turn → playBotTurn

playBotTurn:   get-or-open round → wait for deadline (live chat) → settleDeadline → close
               → ensure at least one candidate (none: bot plays its own legal move under SKIP,
                 or the session is ABORTED under ABORT) → selectMove → outbox.enqueue → dispatch

dispatch:      adapter.submitMove()
               success → command SENT
               illegal-move refusal → command FAILED + round SKIPPED (+MOVE_REJECTED; after
                 3 refusals in one turn, session → FAILED)
               network error → command stays PENDING, retried on a timer
```

Every step begins by reading current persisted state, so `reconcile` is safe to call repeatedly, from any point, any number of times — this underlies both the restart-recovery and duplicate-event-tolerance behavior in Requirement 21.

Other orchestrator entry points: `onSessionStarted` (attach YouTube chat ingestion), `onSessionPaused`, `onSessionEnded` (release streams, end the Lichess game), `resume`, `onChatLost` (pause or abort depending on configuration), and `recover` (run once on process boot to re-attach active sessions).

### Chat ingestion (`apps/api/src/ingestion`, `packages/game-core/src/ingestion`)

```
YouTube poll loop (interval from the API's own response, backoff, quota awareness)
  → ChatIngestionService.handle(message)
       round open?            no → drop
       Redis flood limits (per session, per viewer) → drop + audit (throttled)
       ChatCommandParser: length cap, optional prefix (!move, /m, play), SAN or UCI,
                          legality against the round's FEN, per-viewer rate limit
                          → parsed submission | rejection (with reason)
       CandidatePipeline.processSubmission:
         message-id dedup (Redis cache + unique DB column on platformMessageId)
         one live proposal per viewer per round (new proposal retires the old one)
         per-round distinct-candidate cap
  → mark round dirty → throttled round.updated event published
```

If the chat stream gives up permanently, the service reports it (`onGaveUp`) and the game loop pauses or aborts the session depending on configuration.

### Mode strategies (`packages/modes`)

A mode implements `GameModeStrategy.select({candidates, fen, ply, roundId}) → {selected, canonicalUci, reason}`. `createStrategy(mode, settings)` is the factory; the `Game_Manager` depends only on this interface, never on a concrete mode (Requirement 18).

| Mode | Selection rule | Notes |
| --- | --- | --- |
| Democracy | Candidate with the most distinct supporting viewers; ties broken RANDOM (default) or DETERMINISTIC (earliest-proposed), per setting | Zero candidates at the deadline → one grace-period extension, then `noProposalBehavior` (SKIP or ABORT) |
| Battle Royale | Same selection rule as Democracy | On confirmation, +10 points to every viewer whose live proposal equalled the confirmed move; `ScoreService.awardRound` is idempotent (advisory lock + a `scored` flag) so a round is never scored twice |
| Chaos | Random among candidates: uniform by default, or weighted by distinct-viewer support capped at 3× so one popular move cannot dominate | Dashboard shows the active rule and each candidate's odds |

All three modes share the re-validation guarantee in `selectMove`: the chosen move is re-checked against the live FEN immediately before submission, regardless of which mode chose it (Requirement 7.3, 17.6).

### Adapters

- **Lichess** (`packages/adapters/lichess`): `LichessClient` is an HTTP client (account info, accept/decline challenge, submit move, resign, abort; retries with backoff on 429/5xx). `LichessGameAdapter` implements the shared `GameAdapter` interface. Both the event stream and the per-game stream are NDJSON, parsed line-by-line and exposed as a typed async iterator; `reconnecting()` re-opens a dropped stream with backoff, and every reconnect begins with a fresh full game snapshot (`gameFull`), which is what makes reconciliation after a drop correct. `MockLichess` is a real HTTP server implementing the same endpoints plus test-only controls (`failNext`, `dropStreams`, `playStreamerMove`), used as the `Mock_Harness`.
- **YouTube** (`packages/adapters/youtube`): `YoutubeOAuth` (consent URL, code exchange, refresh), `YoutubeClient` (channel info, broadcast listing, chat page fetch), `streamChat` (a polling loop with dedup, backoff, and separate permanent-vs-transient error classes for `liveChatDisabled`/`liveChatEnded`/`liveChatNotFound`/`rateLimitExceeded`). `MockYoutube` mirrors the real Google endpoints for tests.

### Realtime path (Gateway)

`SessionStateService`, `GameManager`, and the game loop all publish through a shared `EventBus.publish(event)`. Each event is validated against the `WSEvent` discriminated union from `packages/contracts` before being sent over Redis `PUBLISH`; every API worker (including the publisher) receives it over its own Redis subscription, and `RealtimeGateway` forwards matching events to WebSocket clients subscribed to that session. Clients authenticate via cookie or `?token=`; an invalid token closes the socket with code `4401`. Published event types: `session.updated`, `round.opened`, `round.extended`, `round.updated`, `round.closed`, `game.state`, `move.confirmed`, `leaderboard.updated`.

### Frontend (`apps/web/src`)

Built with React + TypeScript + Vite, styled with **Tailwind v4 and neobrutalism UI components (Base UI)** (Requirement 22). Ant Design is not used.

- `setup/` is a three-step wizard (connect YouTube + pick broadcast, configure mode, review and start), built from `components/ui` and themed via `styles/neo.css`.
- `dashboard/DashboardStore.tsx` is the central client-side state store. On every WebSocket open it fetches `GET /api/sessions/:id`, buffers WebSocket events received from the moment the socket opened, then replays the buffer on top of the REST snapshot (using `fenAtOpen` to discard events belonging to a now-stale round). This is what guarantees no missed and no doubled updates across a reconnect. `state.ts` holds the pure reducer.
- `api/client.ts` validates every REST response against the shared Zod schemas; `api/socket.ts` is a reconnecting WebSocket client with backoff; TanStack Query handles REST caching.
- The board is rendered with `react-chessboard` in read-only mode, inside an error boundary.

### REST API surface

| Method and path | Purpose |
| --- | --- |
| `POST /api/auth/google`, `GET /api/auth/google/callback` | Google sign-in; also connects YouTube (Requirement 23) |
| `POST /api/auth/dev-login`, `GET /api/auth/me` | Development sign-in (`ALLOW_DEV_LOGIN=true`, never in production); current user (Requirement 23) |
| `POST /api/lichess/verify`, `GET /api/lichess/verify/callback` | Prove the streamer's Lichess account (Requirement 29) |
| `GET /api/youtube/status`, `POST /api/youtube/connect`, `GET /api/youtube/callback`, `GET /api/youtube/broadcasts` | OAuth flow and broadcast listing |
| `POST /api/sessions`, `GET /api/sessions`, `GET /api/sessions/:id` | Create, list, and live-detail (resync snapshot) |
| `POST /api/sessions/:id/start \| pause \| resume \| stop`, `DELETE /api/sessions/:id` | Session controls |
| `GET /api/health` | PostgreSQL + Redis reachability check |
| `WS /ws` | Subscribe to a session's real-time events |

Every request body and response is validated against a Zod schema from `packages/contracts`, enforced server-side by a validation pipe and reused client-side.

### Security layers (`apps/api/src/security`)

| Concern | Mechanism |
| --- | --- |
| Authentication | Signed JWT, via Bearer header or an HttpOnly `SameSite=Lax` cookie |
| Authorization | Every session lookup is scoped to its owner; a non-owner request gets a 404 |
| CSRF | State-changing, cookie-authenticated requests must come from an allow-listed `Origin` |
| Rate limits | Redis sliding window via an atomic Lua script: per user/IP for HTTP, per viewer/session for chat |
| Secrets at rest | Refresh tokens: AES-256-GCM envelope encryption, random data key per value, wrapped by an HKDF-derived master key from `ENCRYPTION_KEY` |
| OAuth | Single-use `state`, bound to the user, 10-minute TTL |
| Input | Zod on every request body; a strict chat parser; display names stripped of control/bidi characters; a JSON body size limit |
| Output | No echo of submitted values in validation errors; no stack traces in responses; hardening HTTP headers |
| Logging | Credentials redacted; query strings never logged; structured `audit …` lines for security-relevant events |

## Data Models

Prisma schema (`packages/database/prisma/schema.prisma`), summarized:

```
User ──< YoutubeConnection        (encryptedRefreshToken, channelId, status)
User ──< Session ──< SessionTransition      (audit of every state change, with reason)
              └──< Game ──< GameEvent       (raw log of Lichess snapshots)
                      ├──< Round ──< MoveCandidate   (one row per live viewer proposal)
                      │       ├──< ChatEvent         (every chat message inspected, with outcome)
                      │       └──1 MoveCommand       (outbox: at most one per round)
Session ──< Score     (primary key (sessionId, viewerId); the Battle Royale leaderboard)
```

Constraints that matter for correctness:

- `Round`: unique `(gameId, ply, attempt)`. One round per ply; a new `attempt` for the same ply only exists after Lichess has refused the previous attempt's move.
- `MoveCommand.roundId` is unique: a round can never produce two move commands, and therefore never two moves to Lichess.
- `MoveCandidate`: unique `(roundId, viewerId, canonicalUci)`. A new proposal from the same viewer retires their previous row (`valid = false`) rather than adding a second one. There is no separate "vote" concept — the number of distinct viewers currently proposing a move *is* that move's support.
- `ChatEvent`: unique on `platformMessageId` (the YouTube message ID), which makes chat processing idempotent under redelivery.

## Error Handling

| Failure | Behavior |
| --- | --- |
| Lichess stream drops | Adapter reconnects with exponential backoff; each reconnect starts from a fresh full game snapshot, so `reconcile` resynchronizes automatically |
| Lichess stays down | Session moves to **PAUSED**; the stream is retried periodically; the streamer resumes manually once it is back |
| Move send fails (network) | The outbox row stays `PENDING` and is retried; a refusal that arrives after the move actually landed is recognized from the stream and not treated as a failure |
| Lichess refuses a move as illegal | The round is marked `SKIPPED`, a new attempt is opened for the same ply, and the audience is asked again; after 3 refusals in one turn the session moves to **FAILED** for a human to intervene |
| API process restarts | On boot, active sessions are re-attached and `reconcile` is driven to completion for whatever was in flight — at most once, never duplicated |
| YouTube chat is lost | Session moves to **PAUSED**; **Resume** is refused until the chat connection can be re-attached |
| Broadcast ends | Session is stopped and the Lichess game is ended; ingestion stops |

## Correctness Properties


*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should do. Properties bridge human-readable specifications and machine-verifiable correctness guarantees. Because this spec is documentation-only, these properties describe guarantees the existing implementation is claimed to uphold (per `docs/ACCEPTANCE.md` and the test suites under `packages/*/src/__tests__`, `apps/api/src/__tests__`, and `apps/e2e/tests`); they are not new work items.*

### Property 1: Schema validation accepts valid and rejects invalid payloads

For any payload and any Zod schema from `packages/contracts`, the schema accepts the payload if and only if the payload conforms to the schema's shape and constraints; the API responds with a client error for any REST body that fails its schema.

**Validates: Requirements 2.4, 9.2, 24.7**

### Property 2: Candidate and chat-event uniqueness constraints hold

For any round, viewer, and canonical UCI move, at most one live `MoveCandidate` row exists for that triple; for any YouTube chat message ID, at most one `ChatEvent` row is ever stored for that ID, regardless of how many times the same submission or message is processed.

**Validates: Requirements 3.2, 3.3, 12.3, 13.3, 13.4, 15.2, 17.4**

### Property 3: Move notation normalizes to one canonical form

For any legal move expressible in both SAN and UCI from a given FEN, parsing either notation produces the identical canonical UCI string, including for promotion, castling, and capture moves.

**Validates: Requirements 4.1, 4.2, 4.3, 12.1**

### Property 4: Illegal moves are always rejected with a reason

For any move string that is illegal, ambiguous, played by the side not to move, or starting from an empty square in a given position, validation fails and returns a reason; for any move returned by legal-move generation for a position, that same move is accepted as legal by the validator for that position.

**Validates: Requirements 4.4, 4.5, 13.1, 13.2**

### Property 5: Required environment configuration is enforced

For any environment configuration missing `DATABASE_URL` or `REDIS_URL`, startup is rejected; for any configuration where `NODE_ENV` is `production`, startup is rejected unless `JWT_SECRET` is present and at least 32 characters.

**Validates: Requirements 5.2, 5.3**

### Property 6: Session transitions follow the transition table exactly

For any session status and any event, the state machine applies the transition if and only if that (status, event) pair appears in the transition table, moving to precisely the next status the table specifies; for any terminal status (COMPLETED, ABORTED, FAILED), no event produces a transition. Every successful transition persists the new status, a timestamp, and a reason, and emits a status-change event.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 10.2**

### Property 7: At most one open round and at most one move command per round

For any sequence of duplicate "bot's turn" triggers, reconnects, or process restarts applied to a given game, at most one `Round` is ever `OPEN` for that game at a time, and for any given round, at most one `MoveCommand` is ever created and at most one move is ever sent to Lichess for it — including when the submission is retried after a network error or re-attempted after a restart.

**Validates: Requirements 7.1, 7.2, 7.5, 10.6, 21.1**

### Property 8: The selected move is re-validated before submission

For any round and any move selected by a `Mode_Strategy`, if that move is illegal against the FEN current at submission time, the system does not submit it to Lichess.

**Validates: Requirements 7.3, 17.6**

### Property 9: A streamer move discards an open round's candidates

For any open round with any set of live candidates, a streamer-move event closes that round and invalidates every one of its candidates, regardless of how many candidates existed.

**Validates: Requirements 7.4**

### Property 10: NDJSON stream parsing preserves event order

For any sequence of NDJSON-encoded lines — including lines split across network chunks and blank lines — the stream parser yields exactly the sequence of decoded JSON events in the same order they were written, with no event dropped, duplicated, or reordered.

**Validates: Requirements 8.3**

### Property 11: The locally recorded position always matches Lichess after reconciliation

For any discrepancy between the locally recorded position and the position reported by a Lichess game-stream snapshot (including after a reconnect), reconciling against that snapshot leaves the locally recorded position equal to the Lichess-reported position.

**Validates: Requirements 10.4, 21.2**

### Property 12: Confirmed moves and game endings publish the matching event

For any move confirmed by the Lichess game stream, both `move.confirmed` and `game.state` are published with content matching that confirmation; for any terminal game-end event, the session reaches COMPLETED and the stored result matches the event. For any session change that the WebSocket contract defines an event for, the published event is the one the contract specifies and it reaches subscribed clients.

**Validates: Requirements 9.3, 10.3, 10.5, 14.3, 16.4**

### Property 13: Chat polling carries state forward correctly

For any sequence of YouTube chat poll responses, each subsequent poll request uses the `pollingIntervalMillis` and `nextPageToken` returned by the previous response.

**Validates: Requirements 11.3**

### Property 14: Only text chat messages are surfaced, with all required fields

For any batch of raw YouTube chat API items mixing text and non-text event types, the adapter's output includes exactly the text messages, each carrying its message ID, author channel ID, text, and publish time unchanged.

**Validates: Requirements 11.4**

### Property 15: Non-move chat text is always rejected

For any chat message that is not a recognizable move command — arbitrary text, URLs, or empty/whitespace-only text — the command parser returns a rejection with a reason rather than a parsed submission.

**Validates: Requirements 12.2**

### Property 16: Rate limits reject traffic beyond the configured threshold and reset after the window

For any identity (viewer or user/IP) issuing more than the configured number of requests or chat messages within a sliding window, requests beyond the limit are rejected until the window elapses, after which further requests within the new limit are accepted again.

**Validates: Requirements 12.4, 24.4**

### Property 17: The candidate cap is never exceeded

For any round receiving more distinct proposed moves than the configured per-round cap, the number of distinct stored candidates for that round never exceeds the cap.

**Validates: Requirements 13.5**

### Property 18: Chat is only accepted while a round is open

For any chat message arriving while no round is open for its session, the message is rejected and never produces a stored candidate.

**Validates: Requirements 14.2**

### Property 19: Democracy and Battle Royale always select the most-supported candidate, with a consistent tie rule

For any set of candidates with a strictly highest-support member, closing the round selects that member. For any set of candidates where multiple share the highest support, the selected move is always one of the tied leaders; under the deterministic tie-break setting, it is always the earliest-proposed among them.

**Validates: Requirements 15.3, 15.4, 16.1**

### Property 20: No-candidate rounds always follow the configured behavior exactly once

For any round that reaches its deadline with zero candidates, it is extended by the grace period exactly once; if it still has zero candidates after the extension, SKIP always results in the bot playing a legal move of its own and ABORT always ends the session — and this branch is taken only after the single grace extension, never before and never more than once.

**Validates: Requirements 15.5, 15.6**

### Property 21: Battle Royale awards points exactly to the viewers who proposed the confirmed move, exactly once per round

For any set of viewers who proposed the move Lichess confirms, each receives exactly 10 points added to their running total and every other viewer receives none; for any round, re-running or repeating the confirmation event never scores that round a second time; for any sequence of rounds, each viewer's stored total equals the sum of points they earned across all of them.

**Validates: Requirements 16.2, 16.3, 16.5**

### Property 22: Chaos always selects a legal candidate, and weighting respects the cap

For any non-empty set of legal candidates, Chaos's selection — uniform or weighted — is always a member of that candidate set; for any support distribution and a configured weighting cap, no candidate's effective selection weight ever exceeds that cap.

**Validates: Requirements 17.2, 17.3**

### Property 23: Setup errors never leak sensitive detail

For any internal error raised during the setup flow, the message shown to the Streamer never contains a token-like value or internal error/stack-trace detail.

**Validates: Requirements 19.3**

### Property 24: Displayed support shares and the leader marker match the underlying counts

For any set of candidates with given support counts, the displayed share for each candidate equals its support divided by total support across candidates, and the leader marker always indicates the candidate(s) with maximum support.

**Validates: Requirements 20.2**

### Property 25: Dashboard reconnection replays without gaps or duplicates

For any ordering of a REST snapshot fetch and a buffered sequence of WebSocket events spanning a reconnect, applying the snapshot followed by replaying only the events strictly after the snapshot was taken produces the same final state as if no disconnect had occurred, with no event applied twice and none skipped.

**Validates: Requirements 20.7**

### Property 26: A new round always starts with an empty candidate list

For any prior candidate list of any size, once a round is closed (including by a streamer move during an open round), the next round for that game begins with zero candidates.

**Validates: Requirements 20.8**

### Property 27: Dependency unavailability always pauses the session; recovery always allows resume

For any unavailability signal from Lichess or YouTube arriving in any active (non-terminal) session state, the session transitions to PAUSED rather than remaining in or advancing from an active turn state; once the dependency is reported restored, resuming from PAUSED is always possible.

**Validates: Requirements 21.3**

### Property 28: Exactly three refusals fail a turn, never fewer

For any sequence of consecutive move refusals within a single turn, the session reaches FAILED if and only if the sequence reaches 3 refusals; any sequence of fewer than 3 instead reopens the round for a new attempt.

**Validates: Requirements 21.4, 21.5**

### Property 29: Restart recovery reconciles before resuming timers

For any set of sessions that were active when the process stopped, after restart each is restored and its position is reconciled against the live Lichess game state before any round timer for it is allowed to resume.

**Validates: Requirements 21.6**

### Property 30: A submission timeout never produces a duplicate move

For any move submission that times out, the system checks the Lichess game stream for the move's actual outcome before issuing any retry, and never submits the same move twice as a result.

**Validates: Requirements 21.7, 10.6, 21.1**

### Property 31: A broadcast ending always stops ingestion and ends the session

For any broadcast-ended signal arriving in any active session state, chat ingestion stops and the session reaches a terminal outcome (finished or aborted).

**Validates: Requirements 21.8**

### Property 32: Only the session's owner can control it

For any session and any pair of a owning user and a non-owning user, a control request (start/pause/resume/stop) from the owner succeeds and the identical request from the non-owner is rejected.

**Validates: Requirements 23.2**

### Property 33: Token encryption round-trips and never exposes plaintext in storage

For any plaintext refresh token, encrypting it and then decrypting the result returns the original token exactly; the stored ciphertext never contains the plaintext token as a substring.

**Validates: Requirements 24.1**

### Property 34: Credentials never appear in responses or logs

For any API response body or log line produced during normal operation, it never contains a raw credential value (access token, refresh token, bot token, client secret).

**Validates: Requirements 24.2**

### Property 35: OAuth callbacks with invalid state are always rejected

For any OAuth callback whose `state` parameter is missing, malformed, expired, or does not match a previously issued value for that user, the callback is rejected.

**Validates: Requirements 24.3**

### Property 36: Only allow-listed origins can perform state-changing requests

For any state-changing, cookie-authenticated request, it is accepted if and only if its `Origin` header is in the configured `CORS_ORIGINS` allow-list.

**Validates: Requirements 24.5**

### Property 37: Security-relevant events always produce an audit log line

For any event classified as security-relevant (failed authentication, rate-limit rejection, CSRF rejection, OAuth state rejection), an audit log line recording it is written.

**Validates: Requirements 24.8**

## Testing Strategy

This section documents the testing approach already in place (per `docs/ACCEPTANCE.md` and `docs/ARCHITECTURE.md` §2.12), as a record, not as new work to perform.

| Layer | Tool | Scope | Where |
| --- | --- | --- | --- |
| Pure logic / properties | Vitest + fast-check | Chess rules, chat parsing, mode strategies, state machine, crypto round-trip, schema validation — the properties above | `packages/*/src/__tests__` |
| Domain with a real database | Vitest + PostgreSQL (isolated schema per package) | Round lifecycle, outbox uniqueness, candidate/chat-event uniqueness | `packages/game-core`, `packages/database` |
| API integration | Vitest + supertest + real Redis/PostgreSQL + mock Lichess/YouTube | REST validation, WebSocket event delivery, reconciliation, reliability scenarios | `apps/api/src/__tests__` |
| Frontend | Vitest + Testing Library (jsdom) | Dashboard reducer, reconnection replay, rendering of computed values (shares, leader) | `apps/web/src/**/*.test.tsx` |
| Whole product | Playwright, real Chrome | End-to-end flows for all three modes, pause/stop, reliability (AC-01–AC-10) | `apps/e2e/tests` |

**Property tests** (fast-check, ≥100 iterations each) cover universal invariants: schema validation, move normalization, legality, uniqueness/idempotence of candidates and outbox rows, state-machine transition-table conformance, NDJSON parsing, reconciliation against Lichess snapshots, mode-selection rules, rate limiting, and the crypto round-trip.

**Unit/example tests** cover fixed, finite, or UI-presentational requirements that do not vary meaningfully with input: specific checkmate/stalemate fixtures, specific HTTP error codes (403/404/429), specific YouTube error conditions, UI wiring (routes, confirm dialogs, loading indicators), and infrastructure facts (migrations apply, Docker services become healthy, env files document all variables).

**Integration/E2E tests** cover scenarios whose value comes from exercising real wiring across components rather than from input variation: OAuth flow against the mock harness, Lichess/YouTube reconnect timing, full Democracy/Battle Royale/Chaos games end to end, pause/stop stream cleanup, and restart recovery.

Traceability from AC-01 through AC-10 to specific tests is maintained in `docs/ACCEPTANCE.md` and is not duplicated here; Requirement 26 and Requirement 27 in `requirements.md` reference it directly.
