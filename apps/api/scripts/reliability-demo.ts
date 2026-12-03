// Task 23 demo: `JWT_SECRET=$(openssl rand -hex 32) ENCRYPTION_KEY=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo:reliability`
// Plays four outages against mock Lichess and mock YouTube and shows each being absorbed:
//   1. Lichess drops while the bot's move is being sent         -> the move still arrives, once
//   2. Lichess refuses the move                                  -> the audience is asked again for the same ply
//   3. The backend dies with a move selected but not delivered   -> the new process delivers it, once
//   4. YouTube chat fails for good                               -> the session pauses; resume works once it is back
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { loadConfig } from '@crowdchess/config'
import { createApp } from '../src/create-app.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

const lichess = await MockLichess.start()
const youtube = await MockYoutube.start({ pollingIntervalMillis: 50 })
youtube.addBroadcast({ id: 'live1', title: 'Chess vs chat' })

const config = loadConfig({
  ...process.env,
  NODE_ENV: 'development',
  ALLOW_DEV_LOGIN: 'true',
  LICHESS_BOT_TOKEN: lichess.token,
  LICHESS_BASE_URL: lichess.url,
  YOUTUBE_CLIENT_ID: youtube.clientId,
  YOUTUBE_CLIENT_SECRET: youtube.clientSecret,
  YOUTUBE_REDIRECT_URI: 'http://localhost:3001/api/youtube/callback',
  YOUTUBE_API_BASE_URL: youtube.url,
  YOUTUBE_TOKEN_URL: youtube.tokenUrl,
})
const options = {
  retryDelayMs: 150,
  streamRetryMs: 150,
  clientOptions: { maxRetries: 0 },
  adapterOptions: { backoff: { baseMs: 10, maxMs: 40, jitter: 0 }, onReconnect: (i: { stream: string; attempt: number }) => console.log(`    … reconnecting ${i.stream} (attempt ${i.attempt})`) },
  ingestion: { stream: { minIntervalMs: 50, maxConsecutiveFailures: 2, backoff: { baseMs: 10, maxMs: 30 } }, maxRestarts: 1, restartBackoffMs: 50, publishIntervalMs: 100 },
}
const start = async () => {
  const a = await createApp({ config, logLevel: 'error', orchestrator: options })
  await a.listen(0, '127.0.0.1')
  return { app: a, base: `http://127.0.0.1:${(a.getHttpServer().address() as { port: number }).port}` }
}
let { app, base } = await start()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
async function until(what: string, check: () => boolean | Promise<boolean>, ms = 8000) {
  for (let i = 0; i < ms / 25; i++) {
    if (await check()) return
    await sleep(25)
  }
  throw new Error(`timed out waiting for ${what}`)
}

const { token } = (await call('POST', '/api/auth/dev-login', undefined, { displayName: `demo-${Date.now()}`, lichessUsername: "streamer" })).body
const connect = (await call('POST', '/api/youtube/connect', token)).body
await call('GET', `/api/youtube/callback?code=${youtube.issueCode()}&state=${connect.state}`, token)

const db = () => app.get(PrismaService)
let sessionId = ''
const status = async () => (await call('GET', `/api/sessions/${sessionId}`, token)).body.session.status as string
const waitStatus = (s: string) => until(`status ${s}`, async () => (await status()) === s)

async function newGame(gameId: string, settings: object = {}) {
  await db().session.deleteMany({ where: { status: 'WAITING_FOR_LICHESS_CHALLENGE' } })
  sessionId = (await call('POST', '/api/sessions', token, { mode: 'DEMOCRACY', youtubeBroadcastId: 'live1', settings: { streamerLichessUsername: 'streamer', roundDurationSeconds: 2, gracePeriodSeconds: 1, ...settings } })).body.session.id
  await call('POST', `/api/sessions/${sessionId}/start`, token)
  await waitStatus('WAITING_FOR_LICHESS_CHALLENGE')
  await until('event stream', () => (lichess.connections.get('/api/stream/event') ?? 0) > 0)
  lichess.sendChallenge(gameId)
  await waitStatus('STREAMER_TURN')
}
const stop = () => call('POST', `/api/sessions/${sessionId}/stop`, token)
const say = (text: string, viewer: string) => youtube.addMessage('chat-live1', { text, authorChannelId: viewer, authorDisplayName: viewer })
const ok = (what: string, cond: boolean) => {
  console.log(`  ${cond ? '✔' : '✘'} ${what}`)
  if (!cond) process.exitCode = 1
}

// ─── 1 ───
console.log('1. Lichess drops while the bot’s move is being sent')
await newGame('g1')
lichess.playStreamerMove('g1', 'e2e4')
await until('round', async () => (await db().round.count({ where: { status: 'OPEN' } })) > 0)
say('Nf6', 'UCalice')
lichess.failNext(2, 503, { path: /\/move\// })
lichess.dropStreams()
console.log('  Lichess connection dropped; the first two sends will fail')
await until('bot move', () => lichess.botMoves.length === 1, 15000)
await sleep(600)
ok(`the move arrived exactly once: ${lichess.botMoves.join(', ')}`, lichess.botMoves.length === 1 && lichess.botMoves[0] === 'g1:g8f6')
await waitStatus('STREAMER_TURN')
await stop()

// ─── 2 ───
console.log('\n2. Lichess refuses the move')
lichess.reset()
await newGame('g2', { roundDurationSeconds: 2 })
lichess.failNext(1, 400, { path: /\/move\// })
lichess.playStreamerMove('g2', 'e2e4')
await until('bot move', () => lichess.botMoves.length === 1, 15000)
await waitStatus('STREAMER_TURN')
const game2 = await db().game.findFirstOrThrow({ where: { sessionId } })
const rounds = await db().round.findMany({ where: { gameId: game2.id }, orderBy: { attempt: 'asc' } })
ok(`the same ply was put to the audience again: ${rounds.map((r) => `attempt ${r.attempt} ${r.status}`).join(', ')}`, rounds.length === 2 && rounds[1].attempt === 2)
ok('still only one move on the board', lichess.botMoves.length === 1)
await stop()

// ─── 3 ───
console.log('\n3. The backend dies with the move selected but Lichess unreachable')
lichess.reset()
await newGame('g3')
lichess.failNext(1000, 503, { path: /\/move\// })
lichess.playStreamerMove('g3', 'e2e4')
say('e5', 'UCbob')
const game3 = await db().game.findFirstOrThrow({ where: { sessionId } })
await until('a pending command', async () => (await db().moveCommand.findFirst({ where: { gameId: game3.id, status: 'PENDING', attempts: { gt: 0 } } })) !== null, 15000)
console.log('  move e7e5 is in the outbox, undelivered. Killing the process…')
await app.close()
lichess.clearFailures()
;({ app, base } = await start())
console.log('  a new process is up; it resumes from the database')
await until('bot move', () => lichess.botMoves.length === 1, 15000)
await waitStatus('STREAMER_TURN')
await sleep(600)
ok(`the new process delivered it once: ${lichess.botMoves.join(', ')}`, lichess.botMoves.length === 1 && lichess.botMoves[0] === 'g3:e7e5')
await stop()

// ─── 4 ───
console.log('\n4. YouTube chat fails')
lichess.reset()
await newGame('g4', { roundDurationSeconds: 30 })
lichess.playStreamerMove('g4', 'e2e4')
await until('round', async () => (await db().round.count({ where: { gameId: (await db().game.findFirstOrThrow({ where: { sessionId } })).id, status: 'OPEN' } })) > 0)
youtube.failNext(500, 503, { path: /liveChat/ })
await waitStatus('PAUSED')
const pause = await db().sessionTransition.findFirstOrThrow({ where: { sessionId, event: 'PAUSE' } })
ok(`the session paused instead of letting the bot play alone: "${pause.reason}"`, lichess.botMoves.length === 0)
youtube.clearFailures()
youtube.failNext(20, 503, { path: /liveBroadcasts/ })
const refused = await call('POST', `/api/sessions/${sessionId}/resume`, token)
ok(`resume is refused while YouTube is unreachable (HTTP ${refused.status}: ${refused.body.message})`, refused.status === 409)
youtube.clearFailures()
const resumed = await call('POST', `/api/sessions/${sessionId}/resume`, token)
ok(`resume works once YouTube is back (HTTP ${resumed.status}, ${await status()})`, resumed.status === 200)
console.log('\n  … and when the broadcast itself ends:')
youtube.endChat('chat-live1')
await waitStatus('ABORTED')
ok('the session stopped (nobody is left to play)', true)

await app.close()
await lichess.close()
await youtube.close()
process.exit(process.exitCode ?? 0)
