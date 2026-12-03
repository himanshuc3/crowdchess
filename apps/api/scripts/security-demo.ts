// Task 24 demo: `JWT_SECRET=$(openssl rand -hex 32) ENCRYPTION_KEY=$(openssl rand -hex 32) pnpm --filter @crowdchess/api demo:security`
// Shows each protection doing its job against a running API (mock YouTube standing in for Google).
import { randomUUID } from 'node:crypto'
import { MockYoutube } from '@crowdchess/adapters-youtube/testing'
import { loadConfig } from '@crowdchess/config'
import { createApp } from '../src/create-app.js'
import { PrismaService } from '../src/prisma/prisma.service.js'
import { TokenCipher } from '../src/security/token-cipher.js'

const youtube = await MockYoutube.start()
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
const app = await createApp({
  config,
  logLevel: 'silent', // the audit lines (auth.rejected, csrf.blocked, rate_limit.exceeded …) are logged at warn; run with logLevel 'warn' to see them
  rateLimits: { auth: { limit: 5, windowMs: 60_000 } },
  rateLimitPrefix: `demo:rl:${randomUUID()}:`,
})
await app.listen(0, '127.0.0.1')
const base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`

async function call(method: string, path: string, init: { token?: string; cookie?: string; origin?: string; body?: unknown } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.cookie ? { Cookie: init.cookie } : {}),
      ...(init.origin ? { Origin: init.origin } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const text = await res.text()
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null }
}
const ok = (what: string, cond: boolean) => {
  console.log(`  ${cond ? '✔' : '✘'} ${what}`)
  if (!cond) process.exitCode = 1
}

console.log('1. Unauthenticated access is rejected')
for (const [m, p] of [['GET', '/api/sessions'], ['POST', '/api/sessions'], ['POST', '/api/youtube/connect'], ['GET', '/api/auth/me']]) {
  const r = await call(m, p, { body: m === 'POST' ? {} : undefined })
  ok(`${m} ${p} -> ${r.status}`, r.status === 401)
}
ok('a forged token is rejected', (await call('GET', '/api/sessions', { token: 'forged.token.value' })).status === 401)

console.log('\n2. A streamer cannot touch another streamer’s session')
const a = (await call('POST', '/api/auth/dev-login', { body: { displayName: 'A', lichessUsername: 'streamer' } })).body
const b = (await call('POST', '/api/auth/dev-login', { body: { displayName: 'B', lichessUsername: 'streamer' } })).body
const session = (await call('POST', '/api/sessions', { token: a.token, body: { mode: 'DEMOCRACY' } })).body.session
for (const action of ['', '/start', '/stop']) {
  const r = await call(action ? 'POST' : 'GET', `/api/sessions/${session.id}${action}`, { token: b.token })
  ok(`B ${action || 'reads'} A's session -> ${r.status} (indistinguishable from "no such session")`, r.status === 404)
}

console.log('\n3. Cross-site requests riding the session cookie are refused')
const cookieLogin = await fetch(base + '/api/auth/dev-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'cookie', lichessUsername: 'streamer' }) }).catch(() => null)
const cookie = cookieLogin?.headers.getSetCookie()[0]?.split(';')[0]
if (cookie) {
  const evil = await call('POST', '/api/sessions', { cookie, origin: 'https://evil.example', body: { mode: 'DEMOCRACY' } })
  ok(`POST from https://evil.example with the cookie -> ${evil.status}`, evil.status === 403)
  const own = await call('POST', '/api/sessions', { cookie, origin: 'http://localhost:3000', body: { mode: 'DEMOCRACY' } })
  ok(`POST from the dashboard origin -> ${own.status}`, own.status === 201)
} else {
  ok('obtained a session cookie', false)
}

console.log('\n4. Requests above the limit are rejected')
let limited: Awaited<ReturnType<typeof call>> | undefined
for (let i = 0; i < 8 && !limited; i++) {
  const r = await call('POST', '/api/auth/dev-login', { body: { displayName: `burst-${i}` } })
  if (r.status === 429) limited = r
}
ok(`sign-in burst answered 429 with Retry-After: ${limited?.headers.get('retry-after')}s`, limited?.status === 429 && Number(limited.headers.get('retry-after')) > 0)

console.log('\n5. OAuth callback without a valid state is rejected; refresh tokens are encrypted at rest')
const token = a.token // (sign-in is rate limited after step 4)
const bad = await call('GET', `/api/youtube/callback?code=${youtube.issueCode()}&state=made-up`, { token })
ok(`unknown state -> ${bad.status}`, bad.status === 400)
const connect = await call('POST', '/api/youtube/connect', { token })
const good = await call('GET', `/api/youtube/callback?code=${youtube.issueCode()}&state=${connect.body.state}`, { token })
ok(`valid state -> ${good.status}`, good.status === 200)
const replay = await call('GET', `/api/youtube/callback?code=${youtube.issueCode()}&state=${connect.body.state}`, { token })
ok(`the same state again -> ${replay.status} (single use)`, replay.status === 400)
const row = await app.get(PrismaService).youtubeConnection.findFirstOrThrow({ orderBy: { createdAt: 'desc' } })
console.log(`  stored value: ${row.encryptedRefreshToken.slice(0, 40)}…`)
ok('stored as an envelope (v2) and not the Google token', row.encryptedRefreshToken.startsWith('v2.') && !row.encryptedRefreshToken.includes('1//'))
ok('decrypts with the master key', new TokenCipher(config.ENCRYPTION_KEY!).decrypt(row.encryptedRefreshToken).startsWith('1//'))
ok('never present in an API response', !JSON.stringify(good.body).includes('1//'))

console.log('\n6. Response headers')
const h = await call('GET', '/api/health')
ok(`nosniff / DENY / CSP: ${h.headers.get('x-content-type-options')} / ${h.headers.get('x-frame-options')} / ${h.headers.get('content-security-policy')}`, h.headers.get('x-frame-options') === 'DENY')
ok('no X-Powered-By', h.headers.get('x-powered-by') === null)

await app.close()
await youtube.close()
process.exit(process.exitCode ?? 0)
