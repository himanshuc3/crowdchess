// Task 21 demo: `JWT_SECRET=$(openssl rand -hex 32) ENCRYPTION_KEY=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo:battle-royale`
// A Battle Royale session against mock Lichess and mock YouTube. Three rounds of viewers proposing
// moves; after each confirmed move, the viewers who proposed it score 10 and the leaderboard updates.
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
  YOUTUBE_REDIRECT_URI: 'http://localhost:3000/oauth/youtube',
  YOUTUBE_API_BASE_URL: youtube.url,
  YOUTUBE_TOKEN_URL: youtube.tokenUrl,
})
const app = await createApp({ config, logLevel: 'warn', orchestrator: { ingestion: { stream: { minIntervalMs: 50 }, publishIntervalMs: 100 } } })
await app.listen(0, '127.0.0.1')
const base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  return text ? JSON.parse(text) : null
}
async function until(what: string, check: () => boolean | Promise<boolean>, ms = 15000) {
  for (let i = 0; i < ms / 25; i++) {
    if (await check()) return
    await sleep(25)
  }
  throw new Error(`timed out waiting for ${what}`)
}

const { token, user } = await call('POST', '/api/auth/dev-login', undefined, { displayName: `demo-${Date.now()}`, lichessUsername: "streamer" })
const connect = await call('POST', '/api/youtube/connect', token)
await call('GET', `/api/youtube/callback?code=${youtube.issueCode()}&state=${connect.state}`, token)
const { session } = await call('POST', '/api/sessions', token, {
  mode: 'BATTLE_ROYALE',
  youtubeBroadcastId: 'live1',
  settings: { streamerLichessUsername: 'streamer', roundDurationSeconds: 2, gracePeriodSeconds: 1 },
})
const status = async () => (await call('GET', `/api/sessions/${session.id}`, token)).session.status as string
const roundOpen = async () => (await call('GET', `/api/sessions/${session.id}`, token)).round?.status === 'OPEN'

const ws = new WebSocket(`ws://127.0.0.1:${base.split(':').pop()}/ws`, { headers: { Cookie: `cc_session=${token}` } })
ws.on('message', (data) => {
  const m = JSON.parse(data.toString())
  if (m.type === 'leaderboard.updated') {
    console.log('  ws <- leaderboard.updated')
    for (const e of m.entries) console.log(`        ${String(e.rank).padStart(2)}. ${e.viewerDisplayName.padEnd(7)} ${String(e.points).padStart(3)} pts`)
  } else if (m.type === 'round.closed' && m.status === 'SUBMITTING') console.log(`  ws <- the move chosen: ${m.selectedSan}`)
})
await new Promise((r) => ws.once('open', r))
ws.send(JSON.stringify({ event: 'subscribe', data: { sessionId: session.id } }))
await sleep(150)

console.log('Battle Royale session created. Starting, and challenging the bot from "streamer"…\n')
await call('POST', `/api/sessions/${session.id}/start`, token)
await until('waiting', async () => (await status()) === 'WAITING_FOR_LICHESS_CHALLENGE')
await until('event stream', () => (lichess.connections.get('/api/stream/event') ?? 0) > 0)
lichess.sendChallenge('demo-game')
await until('streamer turn', async () => (await status()) === 'STREAMER_TURN')

const rounds: { streamer: string; says: [string, string][]; note: string }[] = [
  { streamer: 'e2e4', note: 'alice and bob back Nf6; carol backs e5', says: [['alice', 'Nf6'], ['bob', 'Nf6'], ['carol', 'e5']] },
  { streamer: 'g1f3', note: 'alice and carol back Nc6; bob backs d6', says: [['alice', 'Nc6'], ['carol', 'Nc6'], ['bob', 'd6']] },
  { streamer: 'f1b5', note: 'everyone agrees on a6, and alice also types it three different ways (still one score)', says: [['alice', 'a6'], ['alice', '!move a6'], ['alice', 'a7a6'], ['bob', 'a6'], ['carol', 'a6'], ['dan', 'a6']] },
]
for (const [i, round] of rounds.entries()) {
  console.log(`\nRound ${i + 1}: the streamer plays ${round.streamer}; ${round.note}`)
  lichess.playStreamerMove('demo-game', round.streamer)
  await until('round open', roundOpen)
  for (const [viewer, text] of round.says) youtube.addMessage(CHAT, { text, authorChannelId: `UC${viewer}`, authorDisplayName: viewer })
  await until('bot reply', () => lichess.botMoves.length === i + 1)
  await until('streamer turn', async () => (await status()) === 'STREAMER_TURN')
  await sleep(400)
}

ws.close()
await call('POST', `/api/sessions/${session.id}/stop`, token)
await app.get(PrismaService).user.delete({ where: { id: user.id } })
await app.close()
await lichess.close()
await youtube.close()
