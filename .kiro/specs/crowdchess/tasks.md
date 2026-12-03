# Implementation Plan: CrowdChess

## Overview

This plan records the whole CrowdChess system. All work is shown as completed (`[x]`) and is not to be redone. Every task, including optional tests and checkpoints, is now complete. Tasks 6, 7, and 9 cover Requirement 22 (frontend stack: Tailwind v4 and neobrutalism components on Base UI), Requirement 23 (production streamer sign-in), and Requirement 28 (production readiness). The language is TypeScript (pnpm and Turborepo monorepo, NestJS API, React and Vite web app).

## Tasks

- [x] 1. Monorepo foundation, contracts, persistence, chess rules, infrastructure (Tasks 1-5)
  - [x] 1.1 Turborepo and pnpm workspace with all apps and packages, `.env.example`, PLAN.md, STEPS_KIRO.md
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_
  - [x] 1.2 Shared Zod contracts: models, enums, WebSocket event union, REST schemas
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
  - [x] 1.3 Prisma schema, uniqueness constraints, migrations applied on API start
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_
  - [x] 1.4 Chess package: SAN/UCI parsing, canonical UCI, legality, game-state checks
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_
  - [x] 1.5 Docker Compose (PostgreSQL 16, Redis 7), Config_Package validation, `infra:check`
    - _Requirements: 5.1, 5.2, 5.3, 5.4_

- [x] 2. Game core, adapters, and API (Tasks 6-11)
  - [x] 2.1 Session state machine with transition table and audit rows
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_
  - [x] 2.2 Game_Manager: rounds, deadlines, outbox, idempotent transitions
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_
  - [x] 2.3 Lichess adapter, NDJSON streams, reconnect with backoff, mock Lichess
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_
  - [x] 2.4 NestJS REST API, WebSocket gateway, Redis pub/sub, pino logging
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_
  - [x] 2.5 Core game loop and reconciler
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_
  - [x] 2.6 YouTube adapter: OAuth, broadcasts, chat polling, mock YouTube
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_

- [x] 3. Chat processing and game modes (Tasks 12-15, 21, 22)
  - [x] 3.1 Command parser
    - _Requirements: 12.1, 12.2, 12.3, 12.4_
  - [x] 3.2 Candidate pipeline
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6_
  - [x] 3.3 Chat ingestion integration
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5_
  - [x] 3.4 Democracy mode
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6_
  - [x] 3.5 Battle Royale mode and leaderboard
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5, 16.6_
  - [x] 3.6 Chaos mode
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6_
  - [x] 3.7 Mode strategy interface and GameAdapter interface
    - _Requirements: 18.1, 18.2, 18.3_

- [x] 4. Dashboard (Tasks 16-19)
  - [x] 4.1 Setup wizard
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5_
  - [x] 4.2 Live dashboard, real-time updates, and reconnection replay
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8_

- [x] 5. Reliability, security, deployment, and acceptance (Tasks 23-25)
  - [x] 5.1 Reliability and recovery
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8_
  - [x] 5.2 Security controls
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.8_
  - [x] 5.3 Dockerfiles, compose stack, e2e profile, README demo
    - _Requirements: 25.1, 25.2, 25.3, 25.4, 25.5_
  - [x] 5.4 Vitest/fast-check suites, Playwright e2e, AC-01 to AC-10 traceability
    - _Requirements: 26.1, 26.2, 26.3, 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 27.7, 27.8, 27.9, 27.10_

- [x] 6. Frontend stack: Tailwind v4 and neobrutalism components on Base UI (Requirement 22)
  - [x] 6.1 Build `apps/web` with Tailwind v4 and neobrutalism UI components (Base UI)
    - Components live in `components/ui` and are themed through `styles/neo.css`
    - Used by the setup wizard and the live dashboard; Ant Design is not used
    - _Requirements: 22.1_
  - [x] 6.2 Document the same stack in README.md, PLAN.md, and `apps/web`
    - _Requirements: 22.2_
  - [x]* 6.3 Write Testing Library tests for the wizard, candidate list with shares and leader marker, and controls
    - _Requirements: 22.1, 20.2, 20.5_

- [x] 7. Production streamer sign-in (Pending, Requirement 23)
  - [x] 7.1 Implement a real streamer sign-in mechanism in `apps/api` auth
    - Issue the existing signed JWT and HttpOnly cookie after successful sign-in
    - Keep owner-scoped session lookups unchanged
    - _Requirements: 23.3_
  - [x] 7.2 Gate sign-in by `CROWDCHESS_ENV`
    - Disable `POST /api/auth/dev-login` in production
    - Reject all sign-in attempts in production when no real mechanism is configured
    - _Requirements: 23.1, 23.3, 23.4_
  - [x] 7.3 Add the sign-in screen and route to the Dashboard
    - Use the production flow when available and the dev sign-in only in development
    - _Requirements: 23.1, 23.3_
  - [x]* 7.4 Write property test for session ownership
    - **Property 32: Only the session's owner can control it**
    - **Validates: Requirements 23.2**
  - [x]* 7.5 Write unit and integration tests for environment gating
    - Dev-login present in development, absent in production, sign-in rejected without a mechanism
    - _Requirements: 23.1, 23.3, 23.4_

- [x] 8. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Production readiness (Pending, Requirement 28)
  - [x] 9.1 Enforce production secrets in Config_Package
    - Require `JWT_SECRET`, `ENCRYPTION_KEY`, `LICHESS_BOT_TOKEN`, and `YOUTUBE_CLIENT_SECRET` when `CROWDCHESS_ENV` is production, and reject startup otherwise
    - Update `.env.example`
    - _Requirements: 28.1, 28.3, 5.3_
  - [x] 9.2 Add an opt-in real-service smoke-test script for Lichess and YouTube
    - Reuse the adapters with real base URLs, skipped unless credentials are provided
    - Follow the procedure in `docs/DEV_TEST_PLAN.md`
    - _Requirements: 28.2_
  - [x] 9.3 Add a production deployment configuration
    - Production compose or equivalent file that injects secrets from the environment and sets `CROWDCHESS_ENV=production`
    - _Requirements: 28.3_
  - [x]* 9.4 Write unit tests for production configuration validation
    - Missing or short secrets reject startup; complete configuration is accepted
    - _Requirements: 28.1, 28.3, 5.3_

- [x] 10. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Production hardening (Tasks H1-H5 in `STEPS_KIRO.md`)
  - [x] 11.1 Production config checks, `TRUST_PROXY`, `Secure` session cookie in production
    - _Requirements: 28.1, 30.1, 23.4_
  - [x] 11.2 WebSocket: cookie-only authentication and `Origin` check (close code 4403)
    - _Requirements: 30.2_
  - [x] 11.3 Reattach the YouTube chat after an API restart, or pause with the reason
    - _Requirements: 30.3_
  - [x] 11.4 Chat flood limits before database lookups
    - _Requirements: 30.4_
  - [x] 11.5 Growing waits for failed move sends, then pause; send on resume
    - _Requirements: 30.5_

- [x] 12. Real streamer sign-in with Google (Tasks H6-H8)
  - [x] 12.1 User identity columns and migration; dev-login only with `ALLOW_DEV_LOGIN=true`
    - _Requirements: 23.5_
  - [x] 12.2 Google sign-in API: one consent for the account and YouTube, user by Google `sub`, state bound to the browser
    - _Requirements: 23.1, 23.2, 23.3, 23.4_
  - [x] 12.3 Google sign-in in the Dashboard (`/oauth/google`), development sign-in as a separate button
    - _Requirements: 23.1, 23.5_

- [x] 13. Lichess account verification (Tasks H9-H11)
  - [x] 13.1 Lichess OAuth (PKCE) verification API; token revoked, bot account refused
    - _Requirements: 29.1, 29.2, 29.3_
  - [x] 13.2 Sessions need a verified account; only its challenge is accepted
    - _Requirements: 29.4, 29.5, 29.6_
  - [x] 13.3 Verification step in the setup wizard (`/oauth/lichess`)
    - _Requirements: 29.7_

- [x] 14. Docs, spec and full verification (Task H12)
  - Ensure `pnpm build`, `pnpm test`, `pnpm e2e` and the Docker stack all pass.
  - _Requirements: 25, 26, 28_

## Notes

- All tasks are implemented and recorded as completed. Do not redo them.
- Tasks marked with `*` are optional and can be skipped for faster MVP.
- Each task references specific requirements for traceability.
- Daily dev servers and e2e runs are not tasks here. Run `pnpm test` and `pnpm e2e` manually.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["14"] }
  ]
}
```

All tasks are complete, so no work remains to schedule. The single wave lists only the last task to satisfy the format.
