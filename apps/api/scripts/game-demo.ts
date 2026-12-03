// Task 10 demo: `JWT_SECRET=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo:game`
// Runs the API against an in-process mock Lichess: the streamer starts a session, challenges the
// bot, plays moves, and the bot answers. A dashboard WebSocket prints what it receives.
// To run against real Lichess instead, set LICHESS_BOT_TOKEN and start the API with `pnpm dev`.
import WebSocket from 'ws'
import { MockLichess } from '@crowdchess/adapters-lichess/testing'
import { loadConfig } from '@crowdchess/config'
import { createApp } from '../src/create-app.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

const mock = await MockLichess.start()
const config = loadConfig({ ...process.env, NODE_ENV: 'development', ALLOW_DEV_LOGIN: 'true', LICHESS_BOT_TOKEN: mock.token, LICHESS_BASE_URL: mock.url })
const app = await createApp({ config, logLevel: 'warn' })
await app.listen(0, '127.0.0.1')
const { port } = app.getHttpServer().address() as { port: number }
const base = `http://127.0.0.1:${port}`

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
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
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await sleep(25)
  }
  throw new Error(`timed out waiting for ${what}`)
}

const { token, user } = await call('POST', '/api/auth/dev-login', undefined, { displayName: `demo-${Date.now()}`, lichessUsername: "streamer" })
const { session } = await call('POST', '/api/sessions', token, {
  mode: 'DEMOCRACY',
  settings: { streamerLichessUsername: 'streamer' },
})
const status = async () => (await call('GET', `/api/sessions/${session.id}`, token)).session.status as string

// Dashboard WebSocket: print what a dashboard would receive.
const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: `cc_session=${token}` } })
ws.on('message', (data) => {
  const m = JSON.parse(data.toString())
  if (m.type === 'session.updated') console.log(`  ws <- session.updated   ${m.status}`)
  else if (m.type === 'round.opened') console.log(`  ws <- round.opened      ply ${m.ply}`)
  else if (m.type === 'round.closed') console.log(`  ws <- round.closed      ${m.status}${m.selectedSan ? ` (${m.selectedSan})` : ''}`)
  else if (m.type === 'game.state') console.log(`  ws <- game.state        moves=[${m.moveList.join(' ')}] turn=${m.turn}`)
  else if (m.type === 'move.confirmed') console.log(`  ws <- move.confirmed    ${m.moveSan} (${m.moveUci})`)
})
await new Promise((r) => ws.once('open', r))
ws.send(JSON.stringify({ event: 'subscribe', data: { sessionId: session.id } }))
await sleep(150)

console.log('1. Streamer starts the session')
await call('POST', `/api/sessions/${session.id}/start`, token)
await until('waiting for challenge', async () => (await status()) === 'WAITING_FOR_LICHESS_CHALLENGE')
await until('event stream', () => (mock.connections.get('/api/stream/event') ?? 0) > 0)

console.log('\n2. Streamer challenges the CrowdChess bot on Lichess; the bot accepts')
mock.sendChallenge('demo-game')
await until('streamer turn', async () => (await status()) === 'STREAMER_TURN')

for (const [i, move] of ['e2e4', 'g1f3', 'f1c4'].entries()) {
  console.log(`\n${3 + i}. Streamer plays ${move}`)
  mock.playStreamerMove('demo-game', move)
  await until('bot reply', () => mock.botMoves.length === i + 1)
  await until('streamer turn', async () => (await status()) === 'STREAMER_TURN')
  console.log(`   bot played ${mock.botMoves[i].split(':')[1]} on Lichess`)
}

console.log('\n6. The streamer resigns; Lichess ends the game')
mock.finishGame('demo-game', 'resign', 'black')
await until('completed', async () => (await status()) === 'COMPLETED')
console.log(`   final session status: ${await status()}`)
await sleep(150)

ws.close()
const prisma = app.get(PrismaService)
await prisma.user.delete({ where: { id: user.id } })
await app.close()
await mock.close()
