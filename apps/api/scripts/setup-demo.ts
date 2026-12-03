// Task 17 demo: `JWT_SECRET=$(openssl rand -hex 32) ENCRYPTION_KEY=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo:setup`
// Runs, request by request, what the web setup flow does: check the YouTube connection, start OAuth,
// finish it as Google's redirect would, list broadcasts, then create and start a session.
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { loadConfig } from '@crowdchess/config'
import { createApp } from '../src/create-app.js'
import { PrismaService } from '../src/prisma/prisma.service.js'

const youtube = await MockYoutube.start({ channelTitle: 'Ada plays chess' })
youtube.addBroadcast({ id: 'live1', title: 'Chess vs chat', lifeCycleStatus: 'live' })
youtube.addBroadcast({ id: 'soon', title: 'Tomorrow’s stream', lifeCycleStatus: 'ready' })
youtube.addBroadcast({ id: 'old', title: 'Last week', lifeCycleStatus: 'complete' })

const config = loadConfig({
  ...process.env,
  NODE_ENV: 'development',
  ALLOW_DEV_LOGIN: 'true',
  YOUTUBE_CLIENT_ID: youtube.clientId,
  YOUTUBE_CLIENT_SECRET: youtube.clientSecret,
  YOUTUBE_REDIRECT_URI: 'http://localhost:3000/oauth/youtube',
  YOUTUBE_API_BASE_URL: youtube.url,
  YOUTUBE_TOKEN_URL: youtube.tokenUrl,
})
const app = await createApp({ config, logLevel: 'warn' })
await app.listen(0, '127.0.0.1')
const base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`

let cookie = ''
async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0]
  console.log(`${method} ${path.split('?')[0]} -> ${res.status}`)
  return text ? JSON.parse(text) : null
}

const { user } = await call('POST', '/api/auth/dev-login', { displayName: `demo-${Date.now()}`, lichessUsername: "magnus_c" })

console.log('\nStep 1: connect YouTube')
console.log('  status:', JSON.stringify(await call('GET', '/api/youtube/status')))
const { redirectUrl, state } = await call('POST', '/api/youtube/connect')
const consent = new URL(redirectUrl)
console.log(`  the browser would go to ${consent.origin}${consent.pathname} (redirect_uri=${consent.searchParams.get('redirect_uri')})`)
console.log('  …the streamer approves; Google sends the browser back with ?code=…&state=…; the web app passes them on:')
const connected = await call('GET', `/api/youtube/callback?code=${youtube.issueCode()}&state=${state}`)
console.log('  callback:', JSON.stringify(connected))
console.log('  status:', JSON.stringify(await call('GET', '/api/youtube/status')))
console.log('  replaying the same state is refused:', (await call('GET', `/api/youtube/callback?code=${youtube.issueCode()}&state=${state}`)).message)

console.log('\nStep 2: choose a broadcast')
const { broadcasts } = await call('GET', '/api/youtube/broadcasts')
for (const b of broadcasts) console.log(`  ${b.id.padEnd(6)} ${b.status.padEnd(9)} "${b.title}"`)

console.log('\nStep 3 and 4: configure Democracy, create and start')
const { session } = await call('POST', '/api/sessions', {
  mode: 'DEMOCRACY',
  youtubeBroadcastId: 'live1',
  settings: { streamerLichessUsername: 'magnus_c', roundDurationSeconds: 30, gracePeriodSeconds: 5, tieBreak: 'RANDOM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50 },
})
console.log('  created:', JSON.stringify({ id: session.id, status: session.status, settings: session.settings }))
console.log('  start  :', JSON.stringify((await call('POST', `/api/sessions/${session.id}/start`)).session))
await new Promise((r) => setTimeout(r, 400))
console.log('  later  :', (await call('GET', `/api/sessions/${session.id}`)).session.status, '(attached to the broadcast chat; waiting for the Lichess challenge)')

console.log('\nValidation the form also checks:')
console.log('  bad round length ->', JSON.stringify((await call('POST', '/api/sessions', { mode: 'DEMOCRACY', settings: { roundDurationSeconds: -5 } })).issues))

await call('POST', `/api/sessions/${session.id}/stop`)
await app.get(PrismaService).user.delete({ where: { id: user.id } })
await app.close()
await youtube.close()
