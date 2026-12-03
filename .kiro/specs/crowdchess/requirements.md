# Requirements Document

## Introduction

CrowdChess turns a livestream audience into an active chess opponent. A streamer connects a YouTube channel, starts a session, and plays White on Lichess against a dedicated CrowdChess bot account that plays Black. Viewers propose moves in YouTube Live Chat. The backend parses and validates the proposals, applies one of three game modes (Democracy, Battle Royale, Chaos), submits the selected move through the Lichess Bot API, and reconciles the resulting game state. A React dashboard mirrors the board, candidates, and session controls in real time.

This document describes the whole existing system, derived from README.md and PLAN.md (Tasks 1-25 and AC-01 to AC-10). It is documentation only. No implementation work is requested by this spec.

Each requirement carries a **Status** line:

- **Done**: the capability is implemented and covered by the README and the execution log.
- **Pending**: the capability is unfinished or not yet built.

The frontend uses Tailwind v4 with neobrutalism components (Base UI), as stated in README.md. Ant Design is not used.

**Correction (hardening work, Tasks H1-H12 in `STEPS_KIRO.md`):** Requirement 23 was earlier marked Done although only the development sign-in existed. It was built afterwards (Google sign-in, Tasks H6-H8) and its criteria below now describe what exists. Requirements 29 and 30 were added for that work. Requirement 28 criterion 2 has been exercised against the mock servers only; the real-service run in `docs/DEV_TEST_PLAN.md` is still to be done by hand.

## Glossary

- **CrowdChess_System**: The whole product, comprising the API, the Dashboard, the shared packages, and the infrastructure.
- **API**: The NestJS backend (`apps/api`) exposing REST controllers and a WebSocket gateway.
- **Dashboard**: The React + TypeScript + Vite frontend (`apps/web`) used by the Streamer.
- **Streamer**: The authenticated user who owns a Session and plays White on Lichess.
- **Viewer**: A YouTube Live Chat participant identified by a stable YouTube channel ID.
- **Bot_Account**: The dedicated Lichess bot account, with the `bot:play` scope, that plays Black.
- **Session**: One CrowdChess run binding a Streamer, a YouTube broadcast, a Game_Mode, and a Lichess game.
- **Session_State_Machine**: The component that validates Session status transitions.
- **Session_Status**: One of DRAFT, CONNECTING_YOUTUBE, WAITING_FOR_LICHESS_CHALLENGE, GAME_READY, STREAMER_TURN, AUDIENCE_TURN, MOVE_SUBMITTING, PAUSED, COMPLETED, ABORTED, FAILED.
- **Game_Manager**: The component that orchestrates turns, rounds, and idempotency.
- **Round**: One audience window in which Viewers propose a move for the Bot_Account.
- **Candidate**: A legal move, in canonical UCI, proposed by one or more Viewers in a Round.
- **Support**: The number of distinct Viewers currently proposing a given Candidate.
- **Mode_Strategy**: A pluggable implementation of the `GameModeStrategy` interface that selects the move for a Round.
- **Game_Mode**: One of Democracy, Battle_Royale, or Chaos.
- **Democracy**: The Game_Mode in which the Candidate with the highest Support wins.
- **Battle_Royale**: The Game_Mode in which Viewers who proposed the played move earn points.
- **Chaos**: The Game_Mode in which a random Candidate is selected.
- **Chess_Package**: The wrapper over chess.js (`packages/chess`) for SAN and UCI parsing, validation, and legal-move generation.
- **Command_Parser**: The component that extracts move commands from chat text.
- **Candidate_Pipeline**: The component that validates parsed submissions against the current FEN, deduplicates them, and stores them.
- **Lichess_Adapter**: The client for the Lichess Bot API, including NDJSON streams.
- **YouTube_Adapter**: The client for YouTube OAuth 2.0, broadcast listing, and Live Chat polling.
- **Chat_Ingestion_Service**: The service that polls chat and feeds the Command_Parser and Candidate_Pipeline.
- **Outbox**: The durable store of move commands, holding at most one move command per Round.
- **Reconciler**: The component that aligns local game records with the authoritative Lichess state.
- **Gateway**: The WebSocket gateway of the API that publishes real-time events to the Dashboard.
- **Leaderboard**: The persistent Battle_Royale ranking of Viewers by points.
- **Token_Vault**: The component that envelope-encrypts stored refresh tokens with AES-256-GCM.
- **Rate_Limiter**: The Redis sliding-window limiter for requests and chat.
- **Contracts_Package**: The shared package of types and Zod schemas (`packages/contracts`).
- **Database_Package**: The Prisma schema, migrations, and client (`packages/database`).
- **Config_Package**: The shared environment loader and Zod validator (`packages/config`).
- **Mock_Harness**: The mock Lichess and mock YouTube servers used by tests and demos.

## Requirements

### Requirement 1: Monorepo Foundation

**User Story:** As a developer, I want a Turborepo and pnpm monorepo with shared packages, so that backend and frontend reuse the same types and tooling.

**Status:** Done (Task 1)

#### Acceptance Criteria

1. THE CrowdChess_System SHALL organize code into `apps/web`, `apps/api`, `packages/contracts`, `packages/chess`, `packages/game-core`, `packages/modes`, `packages/adapters/lichess`, `packages/adapters/youtube`, `packages/database`, and `packages/config`.
2. WHEN `pnpm build` runs, THE CrowdChess_System SHALL type-check every workspace package without errors.
3. WHEN `pnpm dev` runs, THE CrowdChess_System SHALL start the Dashboard on port 3000 and the API on port 3001.
4. THE CrowdChess_System SHALL provide a `.env.example` file that documents every environment variable.
5. THE CrowdChess_System SHALL maintain PLAN.md and STEPS_KIRO.md at the repository root.

### Requirement 2: Shared Contracts

**User Story:** As a developer, I want shared types and Zod schemas, so that REST payloads and WebSocket events are validated identically on both sides.

**Status:** Done (Task 2)

#### Acceptance Criteria

1. THE Contracts_Package SHALL define the models Session, Game, Round, MoveCandidate, Score, ChatEvent, and GameEvent.
2. THE Contracts_Package SHALL define the enums SessionStatus, RoundStatus, and GameMode.
3. THE Contracts_Package SHALL define a discriminated union of WebSocket events containing `session.updated`, `round.opened`, `round.updated`, `round.closed`, `game.state`, `move.confirmed`, and `leaderboard.updated`.
4. WHEN a payload violates a Zod schema, THE Contracts_Package SHALL reject the payload.
5. THE Contracts_Package SHALL export Zod request and response schemas for every REST endpoint.

### Requirement 3: Persistence

**User Story:** As a developer, I want a PostgreSQL schema managed by Prisma, so that sessions, rounds, and scores survive restarts.

**Status:** Done (Task 3)

#### Acceptance Criteria

1. THE Database_Package SHALL define the models User, YoutubeConnection, LichessBotConnection, Session, Game, Round, ChatEvent, MoveCandidate, Score, and GameEvent.
2. THE Database_Package SHALL enforce uniqueness on the combination of round, viewer, and canonical UCI for candidates.
3. THE Database_Package SHALL enforce uniqueness on the platform chat message ID.
4. WHEN `pnpm db:migrate` runs against an empty PostgreSQL 16 database, THE Database_Package SHALL apply all migrations without errors.
5. WHEN the API starts, THE API SHALL apply pending database migrations.

### Requirement 4: Chess Rules

**User Story:** As a developer, I want a single chess rules wrapper, so that every component parses and validates moves the same way.

**Status:** Done (Task 4)

#### Acceptance Criteria

1. WHEN a move is given in SAN or UCI with a FEN, THE Chess_Package SHALL return the move in canonical UCI.
2. WHEN a SAN move and a UCI move describe the same legal move, THE Chess_Package SHALL return the same canonical UCI for both.
3. THE Chess_Package SHALL support promotion in UCI (for example `e7e8q`) and in SAN (for example `e8=Q`).
4. IF a move is illegal, ambiguous, made by the wrong side, or starts from an empty square, THEN THE Chess_Package SHALL return a validation failure with a reason.
5. THE Chess_Package SHALL expose legal-move generation in UCI, and the checks isCheckmate, isStalemate, isGameOver, and whoseTurn.

### Requirement 5: Local Infrastructure and Configuration

**User Story:** As a developer, I want a Docker-based local environment with validated configuration, so that setup is reproducible.

**Status:** Done (Task 5)

#### Acceptance Criteria

1. THE CrowdChess_System SHALL provide a `docker-compose.yml` that starts PostgreSQL 16 and Redis 7 with health checks.
2. IF `DATABASE_URL` or `REDIS_URL` is missing, THEN THE Config_Package SHALL reject startup with a validation error.
3. WHILE `NODE_ENV` equals `production`, THE Config_Package SHALL require a `JWT_SECRET` of at least 32 characters.
4. WHEN `pnpm --filter @crowdchess/api infra:check` runs, THE API SHALL report whether PostgreSQL and Redis are reachable.

### Requirement 6: Session State Machine

**User Story:** As a Streamer, I want session status to follow a defined lifecycle, so that the system never enters an inconsistent state.

**Status:** Done (Task 6)

#### Acceptance Criteria

1. THE Session_State_Machine SHALL permit the forward path DRAFT, CONNECTING_YOUTUBE, WAITING_FOR_LICHESS_CHALLENGE, GAME_READY, STREAMER_TURN, AUDIENCE_TURN, MOVE_SUBMITTING, and back to STREAMER_TURN.
2. THE Session_State_Machine SHALL permit the transition from STREAMER_TURN to COMPLETED.
3. THE Session_State_Machine SHALL permit PAUSED, ABORTED, and FAILED from any non-terminal status, and PAUSED to STREAMER_TURN.
4. IF a transition is not in the transition table, THEN THE Session_State_Machine SHALL reject the transition with an error.
5. WHILE a Session is COMPLETED, ABORTED, or FAILED, THE Session_State_Machine SHALL reject every further transition.
6. WHEN a transition succeeds, THE Session_State_Machine SHALL persist the new status, timestamp, and reason, and emit a status-change event.

### Requirement 7: Game Manager and Rounds

**User Story:** As a Streamer, I want audience rounds opened and closed at the right times, so that the bot plays exactly one move per turn.

**Status:** Done (Task 7)

#### Acceptance Criteria

1. WHEN it becomes the Bot_Account's turn, THE Game_Manager SHALL open one Round with a deadline.
2. THE Game_Manager SHALL keep at most one open Round per game.
3. WHEN a Round closes, THE Game_Manager SHALL invoke the Mode_Strategy and re-validate the selected move against the current FEN before submission.
4. WHEN the Streamer moves while a Round is open, THE Game_Manager SHALL close that Round and discard its stale Candidates.
5. IF a Round close is requested for a Round that is already closed, THEN THE Game_Manager SHALL ignore the duplicate request.

### Requirement 8: Lichess Adapter

**User Story:** As a Streamer, I want the bot to play through the official Lichess Bot API, so that the game is a normal Lichess game.

**Status:** Done (Task 8)

#### Acceptance Criteria

1. THE Lichess_Adapter SHALL authenticate with a Bearer token from `LICHESS_BOT_TOKEN`.
2. THE Lichess_Adapter SHALL provide acceptChallenge, declineChallenge, submitMove, resign, and abort operations.
3. THE Lichess_Adapter SHALL parse the event stream and the game stream as NDJSON and yield typed events as an async iterator.
4. WHEN a Lichess stream is interrupted, THE Lichess_Adapter SHALL reconnect with exponential backoff.
5. IF Lichess responds with HTTP 403, 404, or 429, THEN THE Lichess_Adapter SHALL return a typed error that identifies the status.
6. THE Lichess_Adapter SHALL accept `LICHESS_BASE_URL` so that tests can target the Mock_Harness.

### Requirement 9: Backend API and WebSocket Gateway

**User Story:** As a Streamer, I want a REST and WebSocket API, so that the Dashboard can control sessions and receive live updates.

**Status:** Done (Task 9)

#### Acceptance Criteria

1. THE API SHALL expose REST endpoints for YouTube connect, callback, and broadcast listing, for session create, read, start, pause, resume, and stop, and for health (`/api/health`).
2. WHEN a REST request body is received, THE API SHALL validate the body against the Contracts_Package Zod schema and respond with a client error when validation fails.
3. WHEN a Session changes, THE Gateway SHALL publish the matching event from the Contracts_Package event union to subscribed clients.
4. THE API SHALL use Redis pub/sub to broadcast events across workers.
5. THE API SHALL write structured logs with pino.
6. THE API SHALL load configuration through the Config_Package and not through `@nestjs/config`.

### Requirement 10: Core Game Loop

**User Story:** As a Streamer, I want my Lichess game against the bot tracked end to end, so that the Dashboard always matches Lichess.

**Status:** Done (Task 10)

#### Acceptance Criteria

1. WHEN a Session starts, THE API SHALL wait for a Lichess challenge to the Bot_Account, accept it, and open the game stream.
2. WHEN the Streamer completes a move on Lichess, THE Game_Manager SHALL move the Session to AUDIENCE_TURN and open a Round.
3. WHEN the Lichess game ends, THE API SHALL move the Session to COMPLETED and store the result.
4. THE Reconciler SHALL treat Lichess as authoritative for the game state.
5. WHEN a move is confirmed by the Lichess game stream, THE Gateway SHALL publish `move.confirmed` and `game.state`.
6. THE Outbox SHALL record each bot move command durably before the move is sent to Lichess.

### Requirement 11: YouTube Adapter

**User Story:** As a Streamer, I want to authorize YouTube and read chat from my live broadcast, so that viewers can participate.

**Status:** Done (Task 11)

#### Acceptance Criteria

1. THE YouTube_Adapter SHALL implement the OAuth 2.0 authorization URL, token exchange, refresh-token storage, and automatic access-token refresh.
2. THE YouTube_Adapter SHALL list the Streamer's live broadcasts.
3. WHEN polling chat, THE YouTube_Adapter SHALL honor the `pollingIntervalMillis` returned by YouTube and resume from `nextPageToken`.
4. THE YouTube_Adapter SHALL return only text messages, each with its message ID, author channel ID, text, and publish time.
5. IF YouTube returns `liveChatDisabled`, `liveChatEnded`, `liveChatNotFound`, or `rateLimitExceeded`, THEN THE YouTube_Adapter SHALL return a typed error for that condition.
6. THE YouTube_Adapter SHALL accept `YOUTUBE_API_BASE_URL` and `YOUTUBE_TOKEN_URL` so that tests can target the Mock_Harness.

### Requirement 12: Command Parsing

**User Story:** As a Viewer, I want to propose moves in natural chess notation, so that I can participate without learning special syntax.

**Status:** Done (Task 12)

#### Acceptance Criteria

1. WHEN a chat message contains a SAN move such as `Nf6`, a UCI move such as `g8f6`, or either form after the `!move` prefix, THE Command_Parser SHALL return a parsed submission with the canonical UCI.
2. IF a chat message is not a move (including URLs, arbitrary text, and empty text), THEN THE Command_Parser SHALL return a rejection with a reason.
3. THE Command_Parser SHALL use the YouTube message ID as the idempotency key.
4. IF a Viewer exceeds the per-viewer chat rate limit, THEN THE Command_Parser SHALL reject further messages from that Viewer until the window passes.

### Requirement 13: Candidate Pipeline

**User Story:** As a Streamer, I want only legal, current, deduplicated proposals counted, so that the outcome cannot be gamed.

**Status:** Done (Task 13)

#### Acceptance Criteria

1. WHEN a submission arrives, THE Candidate_Pipeline SHALL validate the move against the Round's FEN.
2. IF a submission is illegal or refers to a closed or stale Round, THEN THE Candidate_Pipeline SHALL reject the submission.
3. WHEN a Viewer submits the same move twice in one Round, THE Candidate_Pipeline SHALL store one Candidate entry for that Viewer and move.
4. THE Candidate_Pipeline SHALL store accepted submissions as MoveCandidate rows and chat messages as ChatEvent rows.
5. THE Candidate_Pipeline SHALL cap the number of distinct Candidates per Round at a configured bound.
6. THE Candidate_Pipeline SHALL use a Redis cache for fast deduplication.

### Requirement 14: Chat Ingestion Integration

**User Story:** As a Streamer, I want chat processed live during audience rounds, so that viewers see their proposals counted immediately.

**Status:** Done (Task 14)

#### Acceptance Criteria

1. WHILE a Session is active, THE Chat_Ingestion_Service SHALL poll YouTube chat and pass each message through the Command_Parser and Candidate_Pipeline.
2. WHILE no Round is open, THE Chat_Ingestion_Service SHALL reject submissions.
3. WHEN a Candidate is added or its Support changes, THE Gateway SHALL publish `round.updated`.
4. WHEN a Session is paused or stopped, or the broadcast ends, THE Chat_Ingestion_Service SHALL stop polling.
5. IF YouTube chat polling fails, THEN THE Chat_Ingestion_Service SHALL retry with backoff.

### Requirement 15: Democracy Mode

**User Story:** As a Streamer, I want the move most viewers propose to be played, so that the audience plays as a team.

**Status:** Done (Task 15)

#### Acceptance Criteria

1. THE Democracy SHALL run each Round for `roundDurationSeconds`, with a default of 20 seconds.
2. WHEN a Viewer proposes a new move in a Round, THE Democracy SHALL replace that Viewer's earlier proposal so that each Viewer supports one move at a time.
3. WHEN a Round closes, THE Democracy SHALL select the Candidate with the highest Support.
4. WHEN several Candidates share the highest Support, THE Democracy SHALL select among them randomly by default, or select the earliest proposed when configured.
5. IF a Round closes with no Candidates, THEN THE Democracy SHALL extend the Round once by a grace period, with a default of 5 seconds.
6. IF the Round still has no Candidates after the grace period, THEN THE Democracy SHALL apply `noProposalBehavior`: SKIP makes CrowdChess play its own legal move, and ABORT ends the Session.

### Requirement 16: Battle Royale Mode

**User Story:** As a Viewer, I want to earn points for proposing the played move, so that I compete with other viewers.

**Status:** Done (Task 21)

#### Acceptance Criteria

1. THE Battle_Royale SHALL run each Round for 20 seconds and select the most-supported Candidate.
2. WHEN Lichess confirms the played move, THE Battle_Royale SHALL award 10 points to each Viewer who proposed that move.
3. THE Battle_Royale SHALL award at most one scored submission per Viewer per Round.
4. WHEN scores change, THE Gateway SHALL publish `leaderboard.updated`.
5. THE Leaderboard SHALL persist Viewer totals across Rounds in the Score table.
6. WHILE the Session mode is Battle_Royale, THE Dashboard SHALL display the Leaderboard with rank, Viewer name, and points.

### Requirement 17: Chaos Mode

**User Story:** As a Streamer, I want a random proposed move played, so that games stay unpredictable.

**Status:** Done (Task 22)

#### Acceptance Criteria

1. THE Chaos SHALL run each Round for a duration between 10 and 15 seconds.
2. WHEN a Round closes, THE Chaos SHALL select uniformly at random among the unique legal Candidates by default.
3. WHERE weighted selection is enabled, THE Chaos SHALL weight each Candidate by its distinct-Viewer Support, up to a configured cap.
4. WHEN a Viewer submits the same move repeatedly, THE Chaos SHALL count one entry for that Viewer and move.
5. THE Dashboard SHALL display the active selection rule and each Candidate's odds.
6. THE Chaos SHALL re-validate the selected move against the current FEN before submission.

### Requirement 18: Mode Strategy Extensibility

**User Story:** As a developer, I want modes behind one interface, so that new modes can be added without changing the Game_Manager.

**Status:** Done (Tasks 7, 15, 21, 22)

#### Acceptance Criteria

1. THE CrowdChess_System SHALL define the `GameModeStrategy` interface in `packages/modes/src/strategy.ts`.
2. THE Game_Manager SHALL depend on the Mode_Strategy interface and not on a concrete mode.
3. THE CrowdChess_System SHALL expose the `GameAdapter` interface in the Contracts_Package so that platforms other than Lichess can be added.

### Requirement 19: Dashboard Setup Flow

**User Story:** As a Streamer, I want a guided setup, so that I can start a session without guessing.

**Status:** Done (Tasks 16, 17)

#### Acceptance Criteria

1. THE Dashboard SHALL provide a three-step setup wizard: connect YouTube and pick the broadcast, configure the Game_Mode, and review and create.
2. WHEN the Streamer chooses Create and start, THE Dashboard SHALL create and start the Session and open the live screen.
3. IF a setup request fails, THEN THE Dashboard SHALL show an error message that does not include tokens or internal error details.
4. WHILE a setup request is in flight, THE Dashboard SHALL show a loading indicator.
5. THE Dashboard SHALL route `/setup` and `/dashboard/:sessionId`.

### Requirement 20: Live Dashboard and Real-Time Updates

**User Story:** As a Streamer, I want to watch the board, candidates, and timer live, so that I can narrate the game to my audience.

**Status:** Done (Tasks 18, 19)

#### Acceptance Criteria

1. THE Dashboard SHALL display a read-only board synchronized from `game.state` events.
2. THE Dashboard SHALL display each Candidate with its Support and share, and mark the leading Candidate.
3. THE Dashboard SHALL display the chat syntax (`e4`, `Nf3`, `e2e4`, `!move e4`) and the rule that proposing the same move adds Support.
4. THE Dashboard SHALL display the move history, the Round countdown, and the Session status.
5. THE Dashboard SHALL provide Pause, Resume, and Stop controls, with a confirmation prompt for Stop.
6. WHEN the WebSocket connection drops, THE Dashboard SHALL show a disconnected indicator and reconnect with backoff.
7. WHEN the WebSocket connection is restored, THE Dashboard SHALL fetch fresh state through REST.
8. WHEN the Streamer moves during an open Round, THE Dashboard SHALL clear that Round's Candidates.

### Requirement 21: Reliability and Recovery

**User Story:** As a Streamer, I want the system to survive outages without duplicate moves, so that a stream is not ruined by a glitch.

**Status:** Done (Task 23, AC-10)

#### Acceptance Criteria

1. THE Game_Manager SHALL produce at most one bot move per Round, including after duplicate events, reconnects, and restarts.
2. WHEN a Lichess stream reconnects, THE Reconciler SHALL compare the stream state with local records before any further move is sent.
3. IF Lichess or YouTube becomes unavailable, THEN THE API SHALL move the Session to PAUSED and allow the Streamer to resume when the service returns.
4. IF Lichess refuses a move as illegal, THEN THE API SHALL mark the attempt failed, reconcile the state, and reopen the Round for the audience.
5. IF Lichess refuses moves for 3 attempts in one turn, THEN THE API SHALL move the Session to FAILED.
6. WHEN the API restarts, THE API SHALL restore active Sessions from the database, reconnect streams, and check the game state before resuming any timer.
7. IF a Lichess move submission times out, THEN THE API SHALL check the game stream before retrying.
8. WHEN the YouTube broadcast ends, THE API SHALL stop ingestion and finish or abort the Session.

### Requirement 22: Frontend Stack

**User Story:** As a maintainer, I want the frontend stack documented consistently, so that the documented design and the code agree.

**Status:** Done

#### Acceptance Criteria

1. THE Dashboard SHALL use Tailwind v4 for styling and neobrutalism components built on Base UI for its user interface components.
2. THE CrowdChess_System documentation SHALL name Tailwind v4 with neobrutalism components (Base UI) as the frontend stack in README.md, PLAN.md, and `apps/web`.

### Requirement 23: Streamer Authentication

**User Story:** As a Streamer, I want to sign in securely with my Google account, so that only I control my sessions and I find them again every time.

**Status:** Done (Tasks H6-H8; earlier marked Done before it was built)

#### Acceptance Criteria

1. WHEN a Streamer chooses to sign in, THE API SHALL send them to Google's consent page for `openid email profile` and read-only YouTube access, with a one-time state.
2. WHEN Google returns to the Dashboard, THE API SHALL accept the result only if the state is unused, unexpired and matches the cookie set in the same browser, and SHALL then identify the Streamer by the Google account (`sub`), so the same person always gets the same user.
3. WHEN the consent included YouTube access, THE API SHALL store the YouTube connection in the same step, with the refresh token encrypted.
4. THE API SHALL issue the session in an HttpOnly, SameSite=Lax cookie that is `Secure` when `NODE_ENV` is `production`.
5. THE API SHALL offer the development sign-in only WHEN `ALLOW_DEV_LOGIN` is `true` AND `NODE_ENV` is not `production`.
6. WHEN a request reaches a session control endpoint, THE API SHALL verify that the caller owns the Session and reject other callers.

### Requirement 24: Security Controls

**User Story:** As a Streamer, I want credentials and viewer data protected, so that a breach or abusive chat cannot harm me.

**Status:** Done (Task 24)

#### Acceptance Criteria

1. THE Token_Vault SHALL store YouTube refresh tokens encrypted with AES-256-GCM, using per-token keys wrapped by `ENCRYPTION_KEY` of at least 32 characters.
2. THE API SHALL keep Lichess and YouTube credentials out of browser responses and logs.
3. WHEN the OAuth callback receives a missing or invalid `state` value, THE API SHALL reject the request.
4. THE Rate_Limiter SHALL limit requests and chat messages with a Redis sliding window.
5. THE API SHALL accept state-changing requests only from origins listed in `CORS_ORIGINS`.
6. THE API SHALL set hardening HTTP headers on responses.
7. THE API SHALL treat chat text as untrusted input and validate all request bodies with Zod.
8. WHEN a security-relevant event occurs, THE API SHALL write an audit log line.

### Requirement 25: Deployment and Demo

**User Story:** As a Streamer or reviewer, I want to run the whole stack in Docker and walk through a demo, so that I can verify the product end to end.

**Status:** Done (Task 25)

#### Acceptance Criteria

1. THE CrowdChess_System SHALL provide `Dockerfile.api` and `Dockerfile.web` as multi-stage builds.
2. WHEN `docker compose up -d --build` runs, THE CrowdChess_System SHALL start postgres, redis, api, and web, and each service SHALL report healthy.
3. THE web container SHALL serve the Dashboard on port 3000 and proxy `/api` and `/ws` to the API.
4. WHERE the `e2e` compose profile is enabled, THE CrowdChess_System SHALL start an API wired to the Mock_Harness with its own database schema and Redis database.
5. THE README.md SHALL document the ten-step demo covering all three Game_Modes.

### Requirement 26: Testing and Acceptance Traceability

**User Story:** As a reviewer, I want each acceptance criterion tied to a passing test, so that I can trust the claims.

**Status:** Done

#### Acceptance Criteria

1. WHEN `pnpm test` runs with PostgreSQL and Redis available, THE CrowdChess_System SHALL run the unit and integration suites with Vitest, including fast-check property tests.
2. WHEN `pnpm e2e` runs, THE CrowdChess_System SHALL run 11 Playwright browser tests in Chrome against the real API with the Mock_Harness.
3. THE CrowdChess_System SHALL map AC-01 through AC-10 to tests in `docs/ACCEPTANCE.md`.

### Requirement 27: Acceptance Criteria AC-01 to AC-10

**User Story:** As a product owner, I want the ten product-level acceptance criteria stated in one place, so that completion is measurable.

**Status:** Done

#### Acceptance Criteria

1. WHEN the Streamer authorizes YouTube, THE CrowdChess_System SHALL list live broadcasts with chat enabled for selection (AC-01).
2. WHEN a Session starts, THE CrowdChess_System SHALL accept a Lichess challenge to the Bot_Account (AC-02).
3. WHEN a Viewer submits a legal SAN or UCI move during a Round, THE CrowdChess_System SHALL record the Candidate and show it on the Dashboard (AC-03).
4. IF a submission is illegal, malformed, stale, or duplicate, THEN THE CrowdChess_System SHALL reject or deduplicate the submission without changing Candidate Support (AC-04).
5. WHEN a Democracy Round closes, THE CrowdChess_System SHALL play the legal Candidate with the highest Support exactly once (AC-05).
6. WHEN a Battle_Royale move is confirmed, THE CrowdChess_System SHALL award points to the Viewers who proposed it and update the Leaderboard (AC-06).
7. WHEN a Chaos Round closes, THE CrowdChess_System SHALL play a legal Candidate chosen by the configured random strategy exactly once (AC-07).
8. THE Dashboard SHALL show the confirmed Lichess game state and move history (AC-08).
9. WHEN the Streamer pauses or stops a Session, THE CrowdChess_System SHALL stop external streams and timers (AC-09).
10. WHEN a transient API or network interruption ends, THE CrowdChess_System SHALL resume without producing a duplicate move (AC-10).

### Requirement 28: Production Readiness

**User Story:** As an operator, I want the system hardened for real use, so that I can run it outside local development.

**Status:** Done

#### Acceptance Criteria

1. WHERE `NODE_ENV` equals `production`, THE CrowdChess_System SHALL run with the Google sign-in described in Requirement 23, and SHALL refuse to start unless `JWT_SECRET` and `ENCRYPTION_KEY` (32+ characters each), `LICHESS_BOT_TOKEN`, `LICHESS_REDIRECT_URI`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REDIRECT_URI` and `GOOGLE_SIGNIN_REDIRECT_URI` are set, naming the missing ones without their values.
2. THE CrowdChess_System SHALL have its Lichess and YouTube integrations verified against the real services using the procedure in `docs/DEV_TEST_PLAN.md`.
3. THE CrowdChess_System SHALL define a deployment target, secret management for `JWT_SECRET`, `ENCRYPTION_KEY`, `LICHESS_BOT_TOKEN`, and `YOUTUBE_CLIENT_SECRET`, and an operations runbook.

### Requirement 29: Lichess Account Verification

**User Story:** As a Streamer, I want to prove which Lichess account is mine, so that nobody else can take over my waiting session by challenging the bot first.

**Status:** Done (Tasks H9-H11)

#### Acceptance Criteria

1. WHEN a Streamer starts verification, THE API SHALL send them to Lichess's consent page with OAuth PKCE (S256), no scope, and a one-time state tied to that Streamer.
2. WHEN Lichess returns, THE API SHALL accept the result only for the Streamer who started it, read the account with the issued token, revoke the token, and record the account on the Streamer; no Lichess token SHALL be stored.
3. IF the proved account is the CrowdChess bot's own account, THEN THE API SHALL refuse it.
4. IF a Streamer without a verified account creates or starts a Session, THEN THE API SHALL refuse with a message saying to verify first.
5. THE API SHALL record the verified account as the Session's `streamerLichessUsername`, ignoring any value in the request, and SHALL use the account verified at the time the Session starts.
6. WHEN a challenge arrives, THE Game_Manager SHALL accept it only from the account verified for a waiting Session and SHALL decline all others.
7. THE Dashboard SHALL ask for verification in the first setup step and SHALL not go on, with or without a stream, until it is done, saying why.

### Requirement 30: Operational Hardening

**User Story:** As an operator, I want the service to stay correct behind a proxy, across restarts and under outages, so that it can run for real streams.

**Status:** Done (Tasks H1-H5)

#### Acceptance Criteria

1. WHERE `TRUST_PROXY` is set, THE API SHALL use the client address forwarded by that many proxies for rate limits and audit, and SHALL ignore forwarded addresses otherwise.
2. THE Gateway SHALL authenticate only with the session cookie (never a token in the URL) and SHALL refuse an upgrade whose `Origin` is not an allowed dashboard origin, with close code 4403.
3. WHEN the API restarts, THE Game_Manager SHALL follow the YouTube chat again for every Session in a game or waiting for a challenge before following its game, SHALL finish connecting Sessions left in `CONNECTING_YOUTUBE`, and IF the chat cannot be followed THEN SHALL pause the Session with the reason.
4. THE Chat_Ingestion_Service SHALL apply its flood limits before any database work.
5. IF a move cannot be sent to Lichess for transient reasons, THEN THE Game_Manager SHALL retry with growing waits (5 s doubling to 60 s), and after 8 failures in a row SHALL pause the Session with the reason and send the same move when it is resumed.
