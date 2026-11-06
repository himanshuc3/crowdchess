// Task 11 demo: `pnpm --filter @crowdchess/adapters-youtube demo`
// Against a mock Google/YouTube server: complete the OAuth flow, list broadcasts, poll chat,
// and show that duplicates, non-text events and a transient outage are handled.
import { RefreshingTokenProvider, streamChat, YoutubeChatEndedError, YoutubeClient, YoutubeOAuth } from '../src/index.js'
import { MockYoutube } from '../src/testing/index.js'

const mock = await MockYoutube.start({ pollingIntervalMillis: 20 })
const oauth = new YoutubeOAuth({
  clientId: mock.clientId,
  clientSecret: mock.clientSecret,
  redirectUri: 'http://localhost:3001/api/youtube/callback',
  tokenUrl: mock.tokenUrl,
})

console.log('1. OAuth')
const consent = new URL(oauth.authorizationUrl('csrf-state'))
console.log(`   consent URL: ${consent.origin}${consent.pathname}?…state=${consent.searchParams.get('state')}&access_type=${consent.searchParams.get('access_type')}`)
const tokens = await oauth.exchangeCode(mock.issueCode()) // what the callback does with ?code=…
console.log(`   exchanged code → access token ${tokens.accessToken.slice(0, 10)}…, refresh token ${tokens.refreshToken.slice(0, 6)}… (kept secret), expires ${tokens.expiresAt.toISOString()}`)

const client = new YoutubeClient({ tokens: new RefreshingTokenProvider(oauth, tokens.refreshToken, { initial: tokens }), baseUrl: mock.url })
console.log(`   channel: ${await client.getChannelId()}`)

console.log('\n2. Auto-refresh')
mock.expireAccessTokens()
console.log(`   access token expired; next call still works → channel ${await client.getChannelId()} (new tokens issued: ${mock.issuedAccessTokens})`)

console.log('\n3. Broadcasts')
mock.addBroadcast({ id: 'live1', title: 'Chess vs chat', lifeCycleStatus: 'live' })
mock.addBroadcast({ id: 'soon', title: 'Tomorrow', lifeCycleStatus: 'ready', liveChatId: null })
for (const b of await client.listBroadcasts()) console.log(`   ${b.id.padEnd(6)} ${b.status.padEnd(9)} chat=${b.liveChatId ?? '—'}  "${b.title}"`)

console.log('\n4. Poll chat (YouTube is made to repeat the whole chat on every poll, and to fail once)')
mock.repeatWholeChat = true
const chat = 'chat-live1'
mock.addMessage(chat, { id: 'm1', text: 'e4', authorChannelId: 'UCalice', authorDisplayName: 'Alice' })
mock.addMessage(chat, { id: 'm2', text: '', type: 'superChatEvent', authorChannelId: 'UCbob' })
mock.addMessage(chat, { id: 'm3', text: 'Nf3', authorChannelId: 'UCcarol', authorDisplayName: 'Carol' })
mock.failNext(1, 503, { path: /liveChat/ })
setTimeout(() => mock.addMessage(chat, { id: 'm4', text: 'd4', authorChannelId: 'UCdan', authorDisplayName: 'Dan' }), 120)
setTimeout(() => mock.endChat(chat), 300)

try {
  for await (const m of streamChat(client, chat, {
    minIntervalMs: 10,
    backoff: { baseMs: 10 },
    onRetry: (i) => console.log(`   (YouTube hiccup, retry ${i.attempt} in ${i.delayMs}ms)`),
  })) {
    console.log(`   ${m.id}  ${m.authorDisplayName.padEnd(6)} (${m.authorChannelId})  "${m.text}"`)
  }
} catch (err) {
  if (!(err instanceof YoutubeChatEndedError)) throw err
  console.log('   chat ended → stream stopped with YoutubeChatEndedError')
}
const polls = mock.requests.filter((r) => r.includes('liveChat')).length
console.log(`   ${polls} polls, each repeating the chat, yet every message appeared once; the super chat was skipped`)
await mock.close()
