## Inspiration

Watching a chess stream is mostly passive. The streamer thinks out loud, chat shouts suggestions, and the streamer picks one or ignores them all. Thousands of people are watching the same position and have opinions about it, but none of them can play.

I wanted to turn that audience into the opponent. With CrowdChess, the streamer plays one side on Lichess and the chat plays the other. Every viewer can propose a move by typing it in YouTube Live Chat, and the crowd's choice is played on the board for real.

## What it does

1. **Set up:** the streamer signs in with Google, which also connects their YouTube channel, and proves their Lichess account. They pick a live stream and a game mode, then challenge the CrowdChess bot on Lichess.
2. **Play:** when it's the chat's turn, a voting round opens. Viewers type moves like `e5`, `Nf6` or `!move O-O`. CrowdChess parses each message, checks it is legal in the current position, and counts one proposal per viewer.
3. **Choose:** when the round closes, a game mode picks the move, and the bot plays it on Lichess.
4. **Watch:** a live dashboard shows the board, the countdown, the candidate moves with their support, and the session controls.

There are three game modes.

- **Democracy:** the move with the most supporters wins. If $s(m)$ is the number of viewers backing move $m$, the played move is
  $$m^* = \arg\max_m \, s(m),$$
  with ties broken at random or in favour of the move proposed first.
- **Battle Royale:** the same choice as Democracy, but every viewer who backed $m^*$ earns 10 points on a leaderboard.
- **Chaos:** a random proposed move is played. In weighted Chaos, support counts but is capped, so a brigade can't completely take over:
  $$P(m) = \frac{\min(3,\, s(m))}{\sum_{m'} \min(3,\, s(m'))}.$$

## How I built it

The project is a TypeScript monorepo (Turborepo and pnpm):

- **API:** NestJS. It runs the game loop, reads YouTube chat, talks to the Lichess Bot API, and pushes live updates over WebSockets.
- **Dashboard:** React, Vite, Tailwind v4 and neobrutalism components on Base UI. The board is react-chessboard.
- **Shared packages:**
  - Zod contracts used by both the API and the dashboard.
  - A chess.js wrapper for move parsing and validation.
  - The game modes.
  - A game-core package with the session state machine and the round lifecycle.
- **Data:** PostgreSQL with Prisma for sessions, rounds, candidates and scores. Redis for rate limits, deduplication and pub/sub between workers.

I built it spec-first with Kiro. The requirements, design and tasks live in `.kiro/specs`. Each task went through the same loop: implement, write tests, run the whole suite, check the behaviour, log what happened, then commit. Lichess and YouTube are replaced by mock servers in the tests, so the browser tests can play a whole game, with chat, without touching the real services. The project has about 1,170 unit and integration tests and 24 Playwright browser tests.

The bot plays Lichess moves through a durable outbox. Each round can produce at most one bot move, so a crash, a retry or a duplicate event can never play the same move twice. Lichess is treated as the source of truth: every game event is reconciled against our records before the bot acts.

The app is deployed on a single AWS Lightsail instance in Mumbai. Docker Compose runs Postgres, Redis, the API and nginx, with Caddy in front for automatic HTTPS and a password gate for the judges.

## Challenges I faced

**Making each move happen exactly once.** Network calls to Lichess can time out after succeeding, the game stream can reconnect and replay state, and the API can restart in the middle of a turn. Two things solved this: a unique constraint (one move command per round, and one round per ply) and reconciling against Lichess's position after every event. When Lichess is unreachable, the bot waits longer after each failed send,
$$d_n = \min\left(60\,\text{s},\; 5\,\text{s} \cdot 2^{\,n-1}\right),$$
and after 8 failures in a row it pauses the session instead of retrying forever.

**A restart that quietly broke the game.** After an API restart, the game was picked up again but the YouTube chat wasn't. The bot then treated chat as offline, closed every round after one second, and played its own fallback moves. Nothing crashed, which made it easy to miss. I wrote a test that restarts the API mid-game, confirmed it failed, then fixed the recovery so the chat is reattached before the game resumes, or the session pauses with a clear reason.

**Who is allowed to challenge the bot?** At first, a waiting session with no username set went to whichever Lichess player challenged first. Now streamers prove their Lichess account with OAuth and PKCE. CrowdChess reads the account and immediately revokes the token, so no Lichess token is stored, and the bot only accepts a challenge from that account.

**Sign-in that is actually secure.** I had a placeholder "Continue with Google" button that never contacted Google. I replaced it with real Google sign-in, using one consent screen for both the account and read-only YouTube access. A one-time state, tied to the browser by a cookie, prevents login CSRF.

**The YouTube quota.** The YouTube Data API has a daily budget of 10,000 units per project, and each chat poll costs 5 units, so
$$\frac{10{,}000}{5} = 2{,}000 \text{ polls per day}.$$
At one poll every 5 seconds, that is under 3 hours of live chat a day, shared between development and production. I added flood limits that run before any database work, and I keep local test streams short.

**Small deployment surprises.** Three of them took real debugging:
- **Repeated password prompts:** with basic auth, browsers asked for the password again and again, and the live-update WebSocket never got through. I replaced it with a small sign-in page that issues a signed 30-day cookie.
- **A cross-site check blocking the gate form:** the form was then blocked because Chrome sends `Origin: null` for form posts from a page with `Referrer-Policy: no-referrer`. The check treated that as a cross-site request.
- **Two stacks sharing one network:** a fixed Docker network name made my dev stack and a production test stack share one network, so requests randomly reached the wrong API.

**Keeping the spec honest.** At one point, the spec marked sign-in as done although only a development stub existed. Checking the spec against the code, and building the missing parts, taught me to treat "done" as something tests prove, not a status line.

## What I learned

- **Distributed correctness at small scale:** idempotent operations, an outbox, and reconciling against an authoritative source matter even with one server and one bot.
- **OAuth in practice:** PKCE, which ID token claims to check, why redirect URIs must match exactly, and how login CSRF works.
- **Streaming APIs:** Lichess's NDJSON game streams and YouTube's polling-based chat, each with its own rate limits and failure modes.
- **Browsers:** how they treat basic auth, WebSocket upgrades and the `Origin` header, which no amount of curl testing would have shown.
- **Testing against mocks:** faithful mock servers for Lichess and Google made it possible to test full games, outages and restarts in seconds.
- **Spec-driven development:** writing requirements first and verifying each task before moving on caught real bugs early, as long as each status was checked against the code.
