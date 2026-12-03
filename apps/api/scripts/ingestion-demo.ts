// Task 14 demo: `JWT_SECRET=$(openssl rand -hex 32) ENCRYPTION_KEY=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo:ingestion`
// The streamer starts a session tied to a (mock) YouTube broadcast and plays 1.e4. The audience
// answers in chat while the round is open; candidates appear on the dashboard WebSocket as they
// come in. When the round ends, the move most viewers proposed is played.
import WebSocket from 'ws'
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { loadConfig } from '@crowdchess/config'
import { createApp } from '../src/create-app.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

const lichess = await MockLichess.start()
const youtube = await MockYoutube.start({ pollingIntervalMillis: 50 })
youtube.addBroadcast({ id: 'live1', title: 'Chess vs chat' })
const CHAT = 'chat-live1'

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
const app = await createApp({ config, logLevel: 'warn', orchestrator: { ingestion: { stream: { minIntervalMs: 50 }, publishIntervalMs: 150 } } })
await app.listen(0, '127.0.0.1')
const { port } = app.getHttpServer().address() as { port: number }
const base = `http://127.0.0.1:${port}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const t0 = Date.now()
const at = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  return text ? JSON.parse(text) : null
}
async function until(what: string, check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return
    await sleep(25)
  }
  throw new Error(`timed out waiting for ${what}`)
}

const { token, user } = await call('POST', '/api/auth/dev-login', undefined, { displayName: `demo-${Date.now()}`, lichessUsername: "streamer" })
const connect = await call('POST', '/api/youtube/connect', token)
const connected = await call('GET', `/api/youtube/callback?code=${youtube.issueCode()}&state=${connect.state}`, token)
console.log(`YouTube channel connected: ${connected.channelId}`)
const { broadcasts } = await call('GET', '/api/youtube/broadcasts', token)
console.log(`Broadcasts: ${broadcasts.map((b: { id: string; title: string }) => `${b.id} "${b.title}"`).join(', ')}\n`)

const { session } = await call('POST', '/api/sessions', token, {
  mode: 'DEMOCRACY',
  youtubeBroadcastId: 'live1',
  settings: { streamerLichessUsername: 'streamer', roundDurationSeconds: 3 },
})
const status = async () => (await call('GET', `/api/sessions/${session.id}`, token)).session.status as string

const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: `cc_session=${token}` } })
ws.on('message', (data) => {
  const m = JSON.parse(data.toString())
  if (m.type === 'session.updated') console.log(`${at()}  ws <- session.updated  ${m.status}`)
  else if (m.type === 'round.opened') console.log(`${at()}  ws <- round.opened     ply ${m.ply}, closes ${new Date(m.closesAt).toISOString().slice(11, 19)}`)
  else if (m.type === 'round.updated') console.log(`${at()}  ws <- round.updated    ${m.candidates.map((c: { san: string; submissionCount: number }) => `${c.san}×${c.submissionCount}`).join('  ')}`)
  else if (m.type === 'round.closed') console.log(`${at()}  ws <- round.closed     ${m.status}${m.selectedSan ? ` (${m.selectedSan})` : ''}`)
  else if (m.type === 'move.confirmed') console.log(`${at()}  ws <- move.confirmed   ${m.moveSan}`)
})
await new Promise((r) => ws.once('open', r))
ws.send(JSON.stringify({ event: 'subscribe', data: { sessionId: session.id } }))
await sleep(150)

await call('POST', `/api/sessions/${session.id}/start`, token)
await until('waiting for challenge', async () => (await status()) === 'WAITING_FOR_LICHESS_CHALLENGE')
await until('event stream', () => (lichess.connections.get('/api/stream/event') ?? 0) > 0)
lichess.sendChallenge('demo-game')
await until('streamer turn', async () => (await status()) === 'STREAMER_TURN')

console.log(`\n${at()}  Streamer plays 1.e4 — the audience has 3 seconds to answer in chat\n`)
lichess.playStreamerMove('demo-game', 'e2e4')
await until('audience turn', async () => (await status()) === 'AUDIENCE_TURN')
await sleep(300)

const say = async (viewer: string, text: string, wait = 350) => {
  console.log(`${at()}  chat  ${viewer.padEnd(6)} "${text}"`)
  youtube.addMessage(CHAT, { text, authorChannelId: `UC${viewer}`, authorDisplayName: viewer })
  await sleep(wait)
}
await say('alice', 'e5')
await say('bob', 'Nf6')
await say('carol', 'nice stream!')
await say('dan', '!move e5')
await say('erin', 'e2e4') // not legal for Black
await say('frank', 'c5', 200)

await until('bot reply', () => lichess.botMoves.length === 1)
console.log(`\n${at()}  The bot played ${lichess.botMoves[0].split(':')[1]} on Lichess (the move most viewers proposed: e5, by alice and dan)`)
await until('streamer turn', async () => (await status()) === 'STREAMER_TURN')
await sleep(300)

ws.close()
await app.get(PrismaService).user.delete({ where: { id: user.id } })
await app.close()
await lichess.close()
await youtube.close()
