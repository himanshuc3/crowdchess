// Task 8 demo: `pnpm --filter @crowdchess/adapters-lichess demo`
// Runs the adapter against the in-process mock Lichess server: connect to the event stream,
// receive a challenge, accept it, receive game state events, and submit a UCI move.
import { LichessClient, LichessGameAdapter } from '../src/index.js'
import { MockLichess } from '../src/testing/index.js'

const mock = await MockLichess.start()
const adapter = new LichessGameAdapter(new LichessClient({ token: mock.token, baseUrl: mock.url }), {
  onReconnect: (i) => console.log(`  (reconnecting ${i.stream}, attempt ${i.attempt}, wait ${i.delayMs}ms)`),
})
const log = (label: string, value: unknown) => console.log(`${label.padEnd(16)} ${JSON.stringify(value)}`)

const account = await new LichessClient({ token: mock.token, baseUrl: mock.url }).getAccount()
log('bot account', account)

const abort = new AbortController()
let gameId = ''
const events = (async () => {
  for await (const event of adapter.streamIncomingEvents(abort.signal)) {
    log('event stream', event)
    if (event.type === 'challenge') await adapter.acceptChallenge(event.challengeId)
    if (event.type === 'gameStart') {
      gameId = event.gameId
      return
    }
  }
})()
setTimeout(() => mock.sendChallenge('demo1'), 50)
await events

let fullCount = 0
const done = (async () => {
  for await (const event of adapter.streamGame(gameId, abort.signal)) {
    log('game stream', event)
    if (event.type === 'gameFull' && ++fullCount === 1) {
      console.log('--- streamer plays e2e4')
      mock.playStreamerMove(gameId, 'e2e4')
    } else if (event.type === 'gameFull') {
      console.log('--- resynced: the reconnect delivered the move played while offline')
      mock.finishGame(gameId, 'resign', 'white')
    } else if (event.type === 'gameState' && event.moves.length === 1) {
      console.log('--- bot submits e7e5')
      await adapter.submitMove(gameId, 'e7e5')
    } else if (event.type === 'gameState' && event.moves.length === 2) {
      console.log('--- connection drops; adapter must reconnect and resync')
      mock.dropStreams()
      mock.playStreamerMove(gameId, 'g1f3') // played while we are offline
    }
  }
})()
await done
abort.abort()
log('bot moves sent', mock.botMoves)
await mock.close()
