// Task 9 demo: `JWT_SECRET=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo`
// Starts the API, creates a session over REST, retrieves it, connects a WebSocket client,
// starts the session and receives the `session.updated` event.
import WebSocket from 'ws'
import { loadConfig } from '@crowdchess/config'
import { createApp } from '../src/create-app.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

const config = loadConfig({ ...process.env, NODE_ENV: 'development', ALLOW_DEV_LOGIN: 'true' })
const app = await createApp({ config, logLevel: 'warn' })
await app.listen(0, '127.0.0.1')
const { port } = app.getHttpServer().address() as { port: number }
const base = `http://127.0.0.1:${port}`
console.log(`API listening on ${base}\n`)

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  console.log(`${method} ${path} -> ${res.status}`)
  return text ? JSON.parse(text) : null
}

const health = await call('GET', '/api/health')
console.log('  ', JSON.stringify(health))

console.log('\nWithout a token:')
await call('GET', '/api/sessions')

const { token, user } = await call('POST', '/api/auth/dev-login', undefined, { displayName: `demo-${Date.now()}`, lichessUsername: "streamer" })
console.log(`\nSigned in as ${user.displayName}`)

const { session } = await call('POST', '/api/sessions', token, { mode: 'DEMOCRACY', settings: { roundDurationSeconds: 25 } })
console.log('  created:', JSON.stringify({ id: session.id, status: session.status, mode: session.mode }))
const fetched = await call('GET', `/api/sessions/${session.id}`, token)
console.log('  retrieved:', JSON.stringify({ status: fetched.session.status, game: fetched.game, round: fetched.round }))
console.log('\nInvalid body:')
console.log('  ', JSON.stringify(await call('POST', '/api/sessions', token, { mode: 'ANARCHY' })))

console.log('\nConnecting WebSocket client')
const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: `cc_session=${token}` } })
const received = new Promise<unknown>((resolve) => {
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString())
    console.log('  ws <-', JSON.stringify(msg))
    if (msg.type === 'session.updated') resolve(msg)
  })
})
await new Promise((resolve) => ws.once('open', resolve))
ws.send(JSON.stringify({ event: 'subscribe', data: { sessionId: session.id } }))
await new Promise((resolve) => setTimeout(resolve, 200))

console.log('\nStarting the session')
await call('POST', `/api/sessions/${session.id}/start`, token)
await received

ws.close()
await call('POST', `/api/sessions/${session.id}/stop`, token)
await call('DELETE', `/api/sessions/${session.id}`, token)
await app.get(PrismaService).user.delete({ where: { id: user.id } })
await app.close()
