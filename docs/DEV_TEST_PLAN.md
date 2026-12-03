# Functional test plan: running CrowdChess in a dev environment

How to run CrowdChess against the real Lichess and the real YouTube Live Chat, what you need for that,
and a checklist of things to try and what you should see. Everything automated (`pnpm test`, `pnpm e2e`)
uses mocks; this plan is for the parts the mocks cannot prove: real accounts, real latency, real chat.

Three levels, each needing more keys than the last. Do them in order; stop wherever you have what you need.

| Level | Real services | Keys needed | Proves |
| --- | --- | --- | --- |
| **L0 Mocks** | none | none | the app itself works on your machine |
| **L1 Lichess only** | Lichess | Lichess bot token | the Lichess side: challenge, moves both ways, confirmation, game end |
| **L2 Full** | Lichess + YouTube | + Google OAuth client, a live broadcast | audience chat → selection → move, all three modes, outages |

---

## 1. Keys and accounts

| What | Where it comes from | Goes in | Notes |
| --- | --- | --- | --- |
| `JWT_SECRET` | `openssl rand -hex 32` | `.env` | 32+ chars. Signs session tokens. |
| `ENCRYPTION_KEY` | `openssl rand -hex 32` | `.env` | 32+ chars. Master key for stored YouTube refresh tokens. Changing it later makes stored tokens unreadable (reconnect YouTube). |
| **Lichess bot account** | lichess.org, a **new** account that has never played a game | – | Becomes a bot permanently (see 2.1). Not your own account. |
| `LICHESS_BOT_TOKEN` | that account's API token with scope **`bot:play`** | `.env` | Treat as a password. |
| Your **streamer** Lichess account | any normal account | – | The one that challenges the bot. Can be your usual account. |
| Google Cloud project | console.cloud.google.com | – | With **YouTube Data API v3** enabled. |
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | OAuth client of type **Web application** | `.env` | Scope used: `youtube.readonly`. |
| `YOUTUBE_REDIRECT_URI` | you choose; must match Google exactly | `.env` and the OAuth client | `http://localhost:3000/oauth/youtube` (a page of the dashboard). |
| `GOOGLE_SIGNIN_REDIRECT_URI` | you choose; must match Google exactly | `.env` and the OAuth client | `http://localhost:3000/oauth/google` (streamer sign-in, same client). |
| `LICHESS_REDIRECT_URI` | you choose | `.env` | `http://localhost:3000/oauth/lichess`. Lichess needs no registration. |
| A YouTube channel that can stream | studio.youtube.com | – | Live streaming must be enabled on the channel (first time it can take up to 24 h to activate). |
| A second Google account (viewer) | any | – | To type in the chat like an audience member. Your own account works for a quick check, but cannot play "audience" and "streamer" distinctly. |

Not needed: any Lichess app registration, a YouTube stream key or OBS (the chat exists as soon as the broadcast does), Docker registry access, or payments.

### Create the `.env`

```bash
cp .env.example .env
# edit .env: set JWT_SECRET and ENCRYPTION_KEY (openssl rand -hex 32 each),
# then the Lichess and YouTube values as you obtain them below.
```

`DATABASE_URL`/`REDIS_URL` in `.env.example` already match the local containers. `CORS_ORIGINS` defaults to `http://localhost:3000`.

---

## 2. One-time setup

### 2.1 Lichess bot account (L1+)

1. Create a **brand-new** Lichess account (for example `crowdchess-bot-yourname`). It must have **no games played**, or the upgrade is refused.
2. Create an API token for it at <https://lichess.org/account/oauth/token/create> with the scope **Play games with the bot API** (`bot:play`). Copy it once; Lichess will not show it again.
3. Upgrade the account to a bot. **This cannot be undone**; the account can only play via the API afterwards.
   ```bash
   curl -d '' https://lichess.org/api/bot/account/upgrade -H "Authorization: Bearer <the token>"
   # expect {"ok":true}
   ```
4. Put the token in `.env` as `LICHESS_BOT_TOKEN`.

### 2.2 Google OAuth client and a broadcast (L2)

1. In Google Cloud Console create a project and **enable "YouTube Data API v3"** (APIs & Services → Library).
2. **OAuth consent screen**: User type *External*, status *Testing*. Add the Google account that owns the YouTube channel under **Test users**. (Apps in Testing mode: refresh tokens last 7 days, so reconnect weekly.)
3. **Credentials → Create credentials → OAuth client ID → Web application.** Add the authorized redirect URIs `http://localhost:3000/oauth/google` and `http://localhost:3000/oauth/youtube`. Copy the client ID and secret into `.env`.
4. In YouTube Studio create a **live stream → Manage → Schedule stream** (or *Stream now*). Set visibility to **Unlisted** or **Private** for testing. Leave **Live chat enabled**. CrowdChess lists it under "Upcoming" or, once live, "Live". **Unverified:** whether YouTube lets viewers type in (and the API return) chat for a broadcast that has not started. The safe route is to actually go live: no OBS needed, YouTube Studio's *Go live → Webcam* streams straight from the browser (OBS is optional; see the README Q&A). Unlisted is fine for testing.
5. Open the broadcast's chat in a second browser/profile signed in as the viewer account (for example from the watch page `https://www.youtube.com/watch?v=<broadcast id>`).

> Quota: the default is 10,000 units/day. Reading chat costs roughly 5 units per poll at the interval YouTube asks for (a few seconds), so about an hour of chat per day on the default quota. A burst of testing can exhaust it; the app treats exhausted quota as "chat lost" and pauses the session (test T-17).

### 2.3 Start it

```bash
pnpm install
docker compose up -d postgres redis      # if port 5432 is taken, set POSTGRES_PORT in .env and DATABASE_URL to match
pnpm db:migrate                          # (first time) applies the migrations
pnpm --filter @crowdchess/api infra:check
pnpm dev                                 # web http://localhost:3000, API http://localhost:3001
```

Or everything in containers: `docker compose up -d --build`, then open <http://localhost:3000> (the same keys apply; details in the README).

Sign in with **Continue with Google** on the home page (the Google account that owns the channel; it must be a test user while the consent screen is in Testing). That also connects the channel. Signing in again is the same streamer, with the same sessions. On the setup page, **Verify with Lichess** with your *streamer* Lichess account before going on: only that account's challenge is accepted.

---

## 3. Level 0: no keys (10 minutes)

| # | Do | Expect |
| --- | --- | --- |
| L0-1 | `pnpm turbo build test --force` | all 22 tasks succeed |
| L0-2 | `pnpm e2e` | 11 tests pass in Chrome |
| L0-3 | `pnpm e2e:demo` | a browser plays the whole demo script slowly, all three modes |
| L0-4 | `pnpm --filter @crowdchess/api demo:reliability` and `demo:security` | every line prints a ✔ |

---

## 4. Level 1: real Lichess, no YouTube

Create the session **without choosing a broadcast** (in the wizard use *Continue without a stream*). Rounds then have no audience and last ~1 second: the bot plays its own simple move so you can test the Lichess plumbing.

**Set the session up:** open <http://localhost:3000>, *Continue with Google*, then *Start a new session* → *Verify with Lichess* (as your streamer account) → *Continue without a stream* → pick a mode → *Continue* → *Create and start*.

**Challenge:** the match screen shows a *Challenge the bot* card with a link; from your streamer Lichess account, it opens `https://lichess.org/?user=<bot name>#friend`, choose **Casual**, **Standard** variant, a time control (e.g. 10+0), and **play White** so the bot is Black. (Which colour the bot has is read from the game, so Black or White both work; the docs assume the audience plays Black.)

| # | Do | Expect |
| --- | --- | --- |
| T-01 | Start the session | status badge: *Waiting for your challenge on Lichess* |
| T-02 | Send the challenge | the bot accepts within a second or two; status → *Your move*; the board shows the starting position from White's side (**AC-02**) |
| T-03 | Play 1.e4 on Lichess | the dashboard board updates; status → *Viewers are choosing*; within ~2 s the bot replies on Lichess; dashboard shows the reply and the move list (**AC-08**) |
| T-04 | Play several more moves | every move appears on the dashboard; each bot move appears **once** on Lichess |
| T-05 | Resign or get mated | the session ends (*Completed*); the dashboard shows the result; the game's stream is released |
| T-06 | New session, challenge from a **different** Lichess account than the username you entered | the challenge is declined (look at the API log: `no session is waiting for a challenge from this player`) |
| T-07 | New session, press **Pause** mid-game, make a move on Lichess, press **Resume** | the bot does not answer while paused; the move is still shown; after Resume the bot answers (**AC-09**) |
| T-08 | **Stop** mid-game | the game ends on Lichess (abort if under 2 moves, otherwise resign); the session shows *Stopped* with no controls (**AC-09**) |

Useful: the API log prints one line per important step (`pnpm dev` terminal). The audit lines (`audit …`) show sign-ins, refused requests, rate limits.

---

## 5. Level 2: real chat

Create a session choosing the **live or upcoming broadcast** you made in 2.2 (the wizard: *Connect YouTube* → Google consent → pick the stream, or paste its link). Use a voting window of 20 s for readable tests (minimum 5).

| # | Do | Expect |
| --- | --- | --- |
| T-10 | In the wizard, *Connect YouTube* | you are sent to Google, approve, and land back on the first step with your channel connected; your streams are listed, and the *Chat connection* panel ticks off as you choose one (**AC-01**) |
| T-11 | Start, challenge, play 1.e4 | a round opens with a countdown |
| T-12 | As the viewer, type `e5` | within ~5 s (YouTube's poll interval) the candidate appears with 1 supporter (**AC-03**) |
| T-13 | Type in the chat as other accounts if you have them: `Nf6`, `!move Nf6`, `g8f6`; plus `nice stream!`, `e9`, `Qxh7` (illegal) | same-move submissions add support; chatter is ignored; malformed/illegal ones add nothing (**AC-04**) |
| T-14 | The same viewer types a different move | their previous proposal is replaced (one live proposal per viewer) |
| T-15 | Let the countdown end | the most-proposed move is played once on Lichess and shown on the dashboard (**AC-05**). With a tie, the *tie-break* setting decides |
| T-16 | A round where nobody types anything | after the grace period the bot plays its own move (or the session aborts if the setting is ABORT) |

### Modes

| # | Do | Expect |
| --- | --- | --- |
| T-20 | New session in **Battle Royale**; viewers propose; one proposal wins | everyone who proposed the played move gets +10; the leaderboard shows ranks with ties sharing a rank (**AC-06**) |
| T-21 | A round where the played move was proposed by nobody (fallback) | no points awarded |
| T-22 | New session in **Chaos (weighted)** | the dashboard shows a "random" rule tag and each candidate's odds; over several rounds the winner is not always the most popular move (**AC-07**) |
| T-23 | Chaos **(uniform)** | every distinct move has equal odds, however many supporters |

### Outages and recovery (the point of Task 23)

| # | Do | Expect |
| --- | --- | --- |
| T-30 | During a round, **restart the API** (Ctrl+C `pnpm dev`, start again) | on start the log says `Resuming game …`; the dashboard reconnects on its own; the round continues or the bot's move is played **once** (**AC-10**) |
| T-31 | Disconnect your network for ~20 s mid-round, reconnect | the API logs reconnects; after it recovers the game is consistent with Lichess; no duplicate move |
| T-32 | Make a move on Lichess **after** the API is stopped, then start the API | the new process reads the position from Lichess and answers |
| T-33 | Revoke the app at <https://myaccount.google.com/permissions> mid-session | the chat fails permanently → session **pauses** with a reason; *Resume* is refused (409) until you reconnect YouTube; the bot does not carry on alone |
| T-34 | End the broadcast in YouTube Studio | the session **stops** (the audience is gone); the Lichess game is ended |
| T-35 | Pause the session, type moves in chat, resume | moves typed while paused are not counted |
| T-36 | Exhaust quota (poll for a long time) or set a wrong `YOUTUBE_CLIENT_SECRET` and start | session pauses/fails with a clear reason on the dashboard timeline |

### Security spot checks

| # | Do | Expect |
| --- | --- | --- |
| T-40 | `curl -i http://localhost:3001/api/sessions` | 401 |
| T-41 | Sign in as a second user (new private window), request the first user's `/api/sessions/<id>` | 404 |
| T-42 | `curl -X POST http://localhost:3001/api/auth/google` 25 times quickly | 429 with `Retry-After` after the 20th |
| T-43 | In `psql`: `SELECT "encryptedRefreshToken" FROM "YoutubeConnection";` | starts with `v2.`, no `1//` Google token in plain |
| T-44 | Search the API log for your tokens/secrets | none appear; URLs have no `?code=`/`state=` |
| T-45 | `curl -i -X POST localhost:3001/api/sessions -H 'Origin: https://evil.example' -H 'Cookie: cc_session=<your cookie>' ...` | 403 |

---

## 6. Looking inside while testing

```bash
# session history: every state change with its reason
docker exec -it crowdchess-pg psql -U crowdchess -c \
 'SELECT "createdAt"::time, "fromStatus", "toStatus", event, reason FROM "SessionTransition" ORDER BY id DESC LIMIT 20;'

# the moves we sent: one row per round, status PENDING → SENT → CONFIRMED (FAILED = Lichess refused)
docker exec -it crowdchess-pg psql -U crowdchess -c \
 'SELECT r.ply, r.attempt, r.status AS round, c.uci, c.status AS command, c.attempts, c."lastError" FROM "Round" r LEFT JOIN "MoveCommand" c ON c."roundId" = r.id ORDER BY r."createdAt" DESC LIMIT 10;'

# live proposals of the current round
docker exec -it crowdchess-pg psql -U crowdchess -c \
 'SELECT "viewerId", "canonicalUci", valid FROM "MoveCandidate" ORDER BY "createdAt" DESC LIMIT 20;'
```

(`crowdchess-pg` is the container name used during development; with `docker compose up` use `docker compose exec postgres psql -U crowdchess`.)

Dashboard WebSocket: browser devtools → Network → WS → `/ws`. Health: `curl localhost:3001/api/health`.

---

## 7. If something is off

| Symptom | Likely cause |
| --- | --- |
| API exits: `JWT_SECRET must be at least 32 characters` | `.env` value too short; use `openssl rand -hex 32` |
| Challenge never accepted | wrong `LICHESS_BOT_TOKEN`/scope, the account is not upgraded to a bot, or the username on the session does not match the challenger |
| `403`/`401` from Lichess in the log | token revoked or missing `bot:play` |
| Google says `redirect_uri_mismatch` | `YOUTUBE_REDIRECT_URI` differs by even one character from the one in the OAuth client |
| Google says `access_denied` / app not verified | add your account under *Test users* on the consent screen |
| Broadcast list is empty | the channel has no scheduled/live broadcast, or you connected a different Google account than the channel owner |
| "no live chat" on start | chat disabled on the broadcast, or the broadcast ended |
| Chat messages never appear | round not open (chat is only read during a round); wrong broadcast; quota exhausted |
| Dashboard shows *Reconnecting* | API not running, or the browser origin is not in `CORS_ORIGINS` |
| Port 5432 / 3000 in use | another Postgres or dev server; set `POSTGRES_PORT`, or stop the other process |
| "Google sign-in is not available on this server yet." | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `GOOGLE_SIGNIN_REDIRECT_URI` or `ENCRYPTION_KEY` is missing |
| Google says `redirect_uri_mismatch` | `<dashboard>/oauth/google` is not registered on the OAuth client |

## 8. Clean up

```bash
docker compose down           # add -v to delete the databases
```

Revoke the app at <https://myaccount.google.com/permissions> and delete the OAuth client and Lichess token if the test accounts are throwaway.

## 9. Known gaps to keep in mind while testing

- Sign-in is development-only. Anyone who can reach the dashboard can create a streamer user. Do not expose this to the internet.
- One API process is assumed to own each game's stream (a second worker is not coordinated yet).
- Real Lichess and YouTube behaviour (latency, rate limits, exact error codes) was only ever exercised against mocks that follow their documented behaviour; this plan is where differences should show up. Please note any, especially the Lichess challenge flow, the YouTube chat poll cadence, and which broadcast states carry a live chat id.
