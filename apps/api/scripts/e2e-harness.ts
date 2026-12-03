// End-to-end test harness: `pnpm --filter @crowdchess/api e2e:harness`
//
// Runs the real CrowdChess API (real PostgreSQL schema `e2e`, real Redis) with a mock Lichess and a
// mock YouTube/Google standing in for the outside world, plus a small control server that lets a test
// (or a person) play the parts of the streamer on Lichess and the viewers in the chat:
//
//   GET  /control/health
//   GET  /control/state                 what the outside world has seen, and what is still open
//   GET  /control/transitions           the session state machine history
//   POST /control/reset                 stop every session, clear mocks and database
//   POST /control/lichess/challenge     { id, challengerId }
//   POST /control/lichess/streamer-move { gameId, uci }
//   POST /control/lichess/finish        { gameId, status, winner }
//   POST /control/youtube/code          { identity? } a one-time authorization code, as Google would issue
//                                       (with identity: a sign-in as that Google account)
//   POST /control/youtube/say           { text, viewer, id? }
//   POST /control/lichess/oauth-code    { username, challenge, redirectUri? } a Lichess OAuth code, as after consent
//   POST /control/lichess/fail          { count, status, path? }  the next requests to Lichess fail (path: a regex source)
//   POST /control/lichess/drop          close every open Lichess stream, as a network drop would
//   POST /control/youtube/fail          { count, status, path? }  the next YouTube API requests fail
//   POST /control/youtube/end-chat      the broadcast ends
//
// It must be its own process: the API needs the SWC loader for decorator metadata, which test runners
// like Playwright do not provide.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { loadConfig } from '@crowdchess/config'
import { SessionStateService } from '@crowdchess/game-core'
import { createApp } from '../src/create-app.js'
import { createRedis } from '../src/infra/redis.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

const API_PORT = Number(process.env.E2E_API_PORT ?? 3301)
const CONTROL_PORT = Number(process.env.E2E_CONTROL_PORT ?? 3302)
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3300)
// In Docker the harness listens on all interfaces (E2E_BIND=0.0.0.0) so the web container and the host can reach it.
const BIND = process.env.E2E_BIND ?? '127.0.0.1'
const SCHEMA = 'e2e'

const baseUrl = process.env.DATABASE_URL ?? 'postgresql://crowdchess:crowdchess@localhost:5432/crowdchess'
const dbUrl = new URL(baseUrl)
dbUrl.searchParams.set('schema', SCHEMA)
// Redis database 5, so the harness's cleanup and its "what is still running" counts never touch the
// keys other tests and development use in database 0.
const redisUrl = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/5'

// A clean database schema with every migration applied.
const databaseDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../packages/database')
const prismaCli = createRequire(path.join(databaseDir, 'package.json')).resolve('prisma/build/index.js')
const prismaSchema = path.join(databaseDir, 'prisma', 'schema.prisma')
const prisma = (args: string[], input?: string) =>
  execFileSync(process.execPath, [prismaCli, ...args, '--schema', prismaSchema], {
    env: { ...process.env, DATABASE_URL: dbUrl.toString(), PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  })
prisma(['db', 'execute', '--stdin'], `DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE;`)
prisma(['migrate', 'deploy'])

const lichess = await MockLichess.start()
const youtube = await MockYoutube.start({ channelTitle: 'E2E Chess Channel', pollingIntervalMillis: 50 })
const addBroadcasts = () => {
  youtube.addBroadcast({ id: 'live1', title: 'Chess vs chat', lifeCycleStatus: 'live' })
  youtube.addBroadcast({ id: 'old1', title: 'Last week’s stream', lifeCycleStatus: 'complete' })
}
addBroadcasts()

const config = loadConfig({
  ...process.env,
  NODE_ENV: 'development',
  ALLOW_DEV_LOGIN: 'true',
  PORT: String(API_PORT),
  DATABASE_URL: dbUrl.toString(),
  REDIS_URL: redisUrl,
  JWT_SECRET: randomBytes(32).toString('hex'),
  ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  LICHESS_BOT_TOKEN: lichess.token,
  LICHESS_BASE_URL: lichess.url,
  YOUTUBE_CLIENT_ID: youtube.clientId,
  YOUTUBE_CLIENT_SECRET: youtube.clientSecret,
  YOUTUBE_REDIRECT_URI: `http://localhost:${WEB_PORT}/oauth/youtube`,
  GOOGLE_SIGNIN_REDIRECT_URI: `http://localhost:${WEB_PORT}/oauth/google`,
  LICHESS_REDIRECT_URI: `http://localhost:${WEB_PORT}/oauth/lichess`,
  // The consent page is the real address (the browser tests intercept it, as they do Google's);
  // the token exchange and account lookup go to the mock through LICHESS_BASE_URL.
  LICHESS_OAUTH_URL: 'https://lichess.org/oauth',
  YOUTUBE_API_BASE_URL: youtube.url,
  YOUTUBE_TOKEN_URL: youtube.tokenUrl,
})
const app = await createApp({
  config,
  logLevel: 'warn',
  eventChannel: `e2e:events:${randomBytes(4).toString('hex')}`,
  corsOrigins: [`http://localhost:${WEB_PORT}`],
  // Every browser test signs in (and Google sign-in is two calls), all from one address within a
  // minute: the production sign-in limit (20 a minute) would refuse them.
  rateLimits: { auth: { limit: 1000, windowMs: 60_000 } },
  // Quick give-up and retry timings, so the outage scenarios play out in seconds.
  orchestrator: {
    retryDelayMs: 300,
    streamRetryMs: 300,
    ingestion: { stream: { minIntervalMs: 100, maxConsecutiveFailures: 2, backoff: { baseMs: 20, maxMs: 50 } }, maxRestarts: 2, restartBackoffMs: 100, publishIntervalMs: 100 },
  },
})
await app.listen(API_PORT, BIND)
const db = app.get(PrismaService)
const redis = createRedis(redisUrl)

async function redisKeys(pattern: string) {
  return redis.keys(pattern)
}

async function reset() {
  // End anything still running so its streams and timers are released, then wipe.
  const state = app.get(SessionStateService)
  for (const s of await db.session.findMany({ where: { status: { notIn: ['COMPLETED', 'ABORTED', 'FAILED', 'DRAFT'] } } })) {
    await state.apply(s.id, { type: 'ABORT' }, 'e2e reset').catch(() => {})
  }
  await new Promise((r) => setTimeout(r, 300))
  await db.chatEvent.deleteMany()
  await db.user.deleteMany() // cascades sessions, games, rounds, candidates, YouTube connections
  lichess.reset()
  youtube.reset()
  youtube.broadcasts.length = 0
  addBroadcasts()
  for (const pattern of ['crowdchess:dedup:*', 'crowdchess:youtube:*', 'crowdchess:round-deadline:*']) {
    const keys = await redisKeys(pattern)
    if (keys.length) await redis.del(...keys)
  }
}

// ─── control server ───

const readJson = async (req: IncomingMessage) => {
  let body = ''
  for await (const chunk of req) body += chunk
  return body ? JSON.parse(body) : {}
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const url = new URL(req.url ?? '/', 'http://x')
  const route = `${req.method} ${url.pathname}`
  try {
    switch (route) {
      case 'GET /control/health':
        return send(200, { ok: true })

      case 'GET /control/state':
        return send(200, {
          lichess: {
            accepted: lichess.accepted,
            declined: lichess.declined,
            botMoves: lichess.botMoves,
            openGameStreams: lichess.openGameStreams,
            openEventStreams: lichess.openEventStreams,
            games: [...lichess.games.values()].map((g) => ({ id: g.id, status: g.status, winner: g.winner ?? null, moves: g.moves })),
          },
          youtube: { chatPolls: youtube.chatPolls },
          redis: { roundDeadlineKeys: (await redisKeys('crowdchess:round-deadline:*')).length },
        })

      case 'GET /control/transitions': {
        const rows = await db.sessionTransition.findMany({ orderBy: { id: 'asc' } })
        return send(200, rows.map((r) => ({ sessionId: r.sessionId, from: r.fromStatus, to: r.toStatus, event: r.event, reason: r.reason })))
      }

      case 'POST /control/reset':
        await reset()
        return send(200, { ok: true })

      case 'POST /control/lichess/challenge': {
        const { id, challengerId = 'e2e_streamer' } = await readJson(req)
        lichess.sendChallenge(id, { id: String(challengerId).toLowerCase(), name: challengerId })
        return send(200, { ok: true })
      }
      case 'POST /control/lichess/streamer-move': {
        const { gameId, uci } = await readJson(req)
        lichess.playStreamerMove(gameId, uci)
        return send(200, { ok: true })
      }
      case 'POST /control/lichess/finish': {
        const { gameId, status = 'resign', winner } = await readJson(req)
        lichess.finishGame(gameId, status, winner)
        return send(200, { ok: true })
      }

      case 'POST /control/lichess/oauth-code': {
        // What Lichess does when `username` approves the consent page carrying `challenge`.
        const { username = 'e2e_streamer', challenge, redirectUri } = await readJson(req)
        return send(200, { code: lichess.issueOAuthCode({ username, challenge, redirectUri }) })
      }
      case 'POST /control/lichess/fail': {
        const { count = 1, status = 503, path } = await readJson(req)
        lichess.failNext(count, status, path ? { path: new RegExp(path) } : {})
        return send(200, { ok: true })
      }
      case 'POST /control/lichess/drop':
        lichess.dropStreams()
        return send(200, { ok: true })
      case 'POST /control/youtube/fail': {
        const { count = 1, status = 503, path } = await readJson(req)
        youtube.failNext(count, status, path ? { path: new RegExp(path) } : {})
        return send(200, { ok: true })
      }
      case 'POST /control/youtube/end-chat':
        youtube.endChat('chat-live1')
        return send(200, { ok: true })

      case 'POST /control/youtube/code': {
        // With { identity: { sub, email?, name? } } the consent is a Google sign-in as that account.
        const { identity } = await readJson(req).catch(() => ({}))
        return send(200, { code: youtube.issueCode(identity ? { identity } : {}) })
      }
      case 'POST /control/youtube/say': {
        const { text, viewer = 'viewer', id } = await readJson(req)
        youtube.addMessage('chat-live1', { text, authorChannelId: `UC${viewer}`, authorDisplayName: viewer, id })
        return send(200, { ok: true })
      }
    }
    send(404, { message: `no control route ${route}` })
  } catch (err) {
    send(500, { message: (err as Error).message })
  }
}

const control = createServer((req, res) => void handle(req, res))
await new Promise<void>((resolve) => control.listen(CONTROL_PORT, BIND, resolve))
console.log(`[e2e] API http://127.0.0.1:${API_PORT} | control http://127.0.0.1:${CONTROL_PORT} | web expected on http://localhost:${WEB_PORT}`)

const shutdown = async () => {
  control.close()
  await app.close().catch(() => {})
  await lichess.close().catch(() => {})
  await youtube.close().catch(() => {})
  redis.disconnect()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
