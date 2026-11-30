# Acceptance criteria: where each one is verified

Every criterion is checked by an automated test that drives the real application (real API, real
PostgreSQL and Redis; only Lichess and YouTube/Google are mocks). The browser tests use a real Chrome.

| ID | Criterion | Verified by |
| --- | --- | --- |
| AC-01 | Streamer can authorize YouTube and select a live broadcast with chat | Playwright `democracy.spec.ts` › *a full Democracy game* (setup wizard: sign in from the home page, consent, stream pick); `setup.spec.ts`; API `youtube.test.ts` |
| AC-02 | Session can create/accept a Lichess challenge against the bot | Playwright › *a full Democracy game* (`accepted: [e2egame1]`); API `game-loop.test.ts` |
| AC-03 | Viewer can submit a legal SAN or UCI move in chat and see acceptance | Playwright › *a full Democracy game* (SAN, `!move` prefix and UCI forms accepted and shown); `parser.test.ts`, `pipeline.test.ts` |
| AC-04 | Illegal, malformed, stale and duplicate submissions are safely rejected/deduplicated | Playwright › *rejects what it should*; `parser.test.ts`, `pipeline.test.ts`, `redis-dedup-cache.test.ts` |
| AC-05 | Democracy selects the move most viewers proposed and executes it once | Playwright › *a full Democracy game* (Nf6 with 3 supporters beats first-proposed e5; `botMoves` length 1); `democracy.test.ts` |
| AC-06 | Battle Royale awards points to viewers who proposed the played move and updates the leaderboard | Playwright › *Battle Royale: viewers who proposed the played move score…*, *…no points when nobody proposed…*; `battle-royale.test.ts`, `scores.test.ts` |
| AC-07 | Chaos selects a legal candidate using the configured random strategy and executes it once | Playwright › *Chaos (weighted)*, *Chaos (uniform)*; `chaos.test.ts` (property test: always legal) |
| AC-08 | Dashboard reflects confirmed Lichess game state and move history | Playwright › *a full Democracy game* (board, move table, turn); `websocket.test.ts`, web `realtime.integration.test.tsx` |
| AC-09 | Streamer can pause and stop; external streams and timers are cleaned up | Playwright › *pausing stops the audience round; stopping ends the game and releases every stream and timer*, *a game that ends on Lichess completes the session…* |
| AC-10 | Recovers from a transient API/network interruption without duplicate moves | Playwright `reliability.spec.ts` › *AC-10: a Lichess outage while the move is being sent…*, *losing the YouTube chat pauses…*, *when the broadcast ends…*; API `game-loop.test.ts` (retry, refusal reopen, stream loss, restart recovery) |

## Appendix B demo script

| Step | Where it is exercised |
| --- | --- |
| 1 connect YouTube, pick a live broadcast | setup wizard, `setUpSession` in `apps/e2e/tests/support.ts` |
| 2 challenge the bot, bot accepts | `control.challenge` |
| 3 board synchronised, audience controls Black | *a full Democracy game* |
| 4 streamer moves White on Lichess | `control.streamerMoves` |
| 5 round opens, viewers propose | `control.say` |
| 6 counts and winning move on the dashboard | candidate table assertions |
| 7 move submitted and confirmed through Lichess | `botMoves`, board update |
| 8 Battle Royale (points, leaderboard) then Chaos (random selection) | the Battle Royale and Chaos specs |
| 9 end the session; result, history, summary | *pausing stops…* (Stop), *a game that ends on Lichess…* |

## Running the checks

```bash
pnpm turbo build test --force     # unit + integration, 22 tasks (needs PostgreSQL + Redis)
pnpm e2e                          # the 11 browser tests, against Vite + the in-process harness
# or, entirely in containers (see README, "Testing in Docker"):
docker compose --profile e2e up -d --build e2e-harness web-e2e
E2E_EXTERNAL=1 E2E_BASE_URL=http://localhost:3300 pnpm e2e
```
