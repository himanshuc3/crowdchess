// Task 19 demo: a stand-in for the CrowdChess API that plays a scripted game, so the dashboard can be
// watched without Lichess or YouTube.
//
//   pnpm --filter @crowdchess/web mock:backend            (listens on :3101)
//   VITE_API_TARGET=http://localhost:3101 pnpm --filter @crowdchess/web dev
//   open http://localhost:3000/dashboard/550e8400-e29b-41d4-a716-446655440000
//
// It speaks the same REST and WebSocket protocol as the real API, with real round lifecycles:
// the streamer moves, viewers propose (support grows and shifts), the round closes, the most
// supported move is played. `POST /__drop` cuts every WebSocket so you can watch the dashboard
// reconnect and resync; `POST /__streamer-moves-early` moves the streamer mid-round.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { applyMove, replayMoves } from '@crowdchess/chess'
import type { WSEvent } from '@crowdchess/contracts'
import { WebSocket, WebSocketServer } from 'ws'

const PORT = Number(process.env.PORT ?? 3101)
const ROUND_SECONDS = Number(process.env.ROUND_SECONDS ?? 12)
const SESSION_ID = '550e8400-e29b-41d4-a716-446655440000'
const USER = { id: '550e8400-e29b-41d4-a716-446655440099', displayName: 'Demo Streamer', lichessUsername: 'demo_streamer' }
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

// Scripted game: what the streamer plays, and what the viewers are choosing between each time.
const STREAMER = ['e2e4', 'g1f3', 'f1b5', 'b5a4']
const VIEWER_OPTIONS = [
  ['e7e5', 'c7c5', 'e7e6'],
  ['b8c6', 'd7d6', 'g8f6'],
  ['g8f6', 'f8c5', 'f8e7'],
  ['d7d6', 'b7b5', 'f8e7'],
]

interface Candidate { candidateId: string; canonicalUci: string; san: string; submissionCount: number }
const model = {
  status: 'WAITING_FOR_LICHESS_CHALLENGE',
  moves: [] as string[],
  fen: START,
  round: null as null | { id: string; ply: number; status: string; opensAt: string; closesAt: string; extended: boolean; selectedMove: string | null; candidates: Candidate[] },
  paused: false,
  stopped: false,
}
let roundCounter = 0
const uuid = (n: number) => `550e8400-e29b-41d4-a716-4466554${String(n).padStart(5, '0')}`

const wss = new WebSocketServer({ noServer: true })
const sockets = new Set<WebSocket>()
const broadcast = (event: WSEvent) => sockets.forEach((s) => s.readyState === s.OPEN && s.send(JSON.stringify(event)))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const log = (m: string) => console.log(`[mock ${new Date().toISOString().slice(11, 19)}] ${m}`)

const setStatus = (status: string) => {
  model.status = status
  broadcast({ type: 'session.updated', sessionId: SESSION_ID, status: status as never, mode: 'DEMOCRACY' })
}
const gameState = () => {
  const replay = replayMoves(null, model.moves)
  broadcast({
    type: 'game.state', sessionId: SESSION_ID, gameId: uuid(1), fen: model.fen, turn: model.fen.split(' ')[1] === 'w' ? 'white' : 'black',
    moveList: replay.san, isCheck: false, isCheckmate: false, isStalemate: false, isGameOver: false,
  })
}
const sanOf = (uci: string) => replayMoves(null, [...model.moves, uci]).san.at(-1)!
const apply = (uci: string) => {
  model.moves.push(uci)
  model.fen = applyMove(model.fen, uci)
}

let skipRound = false
async function play() {
  setStatus('GAME_READY')
  await sleep(800)
  setStatus('STREAMER_TURN')
  gameState()
  for (let i = 0; i < STREAMER.length && !model.stopped; i++) {
    await sleep(3000)
    while (model.paused) await sleep(300)
    apply(STREAMER[i])
    log(`streamer plays ${replayMoves(null, model.moves).san.at(-1)}`)
    gameState()
    setStatus('AUDIENCE_TURN')

    // The round
    const options = VIEWER_OPTIONS[i]
    const id = uuid(10 + ++roundCounter)
    const opensAt = new Date()
    const closesAt = new Date(opensAt.getTime() + ROUND_SECONDS * 1000)
    const candidates: Candidate[] = []
    model.round = { id, ply: model.moves.length, status: 'OPEN', opensAt: opensAt.toISOString(), closesAt: closesAt.toISOString(), extended: false, selectedMove: null, candidates }
    broadcast({ type: 'round.opened', sessionId: SESSION_ID, roundId: id, ply: model.round.ply, mode: 'DEMOCRACY', closesAt: closesAt.toISOString() })
    const publish = () => broadcast({ type: 'round.updated', sessionId: SESSION_ID, roundId: id, candidates: candidates.map((c) => ({ ...c })), totalSubmissions: candidates.reduce((n, c) => n + c.submissionCount, 0) })

    skipRound = false
    while (Date.now() < closesAt.getTime() && !skipRound && !model.stopped) {
      await sleep(1100)
      if (model.paused) continue
      const pick = options[Math.floor(Math.random() * options.length)]
      // the first option is proposed more often, so there is usually a clear leader that can still be overtaken
      const uci = Math.random() < 0.4 ? options[0] : pick
      const existing = candidates.find((c) => c.canonicalUci === uci)
      if (existing) existing.submissionCount++
      else candidates.push({ candidateId: uuid(100 + roundCounter * 10 + candidates.length), canonicalUci: uci, san: sanOf(uci), submissionCount: 1 })
      publish()
    }

    if (skipRound) {
      // The streamer moved early: the position changed under the round.
      log('streamer moved early; the round is void')
      broadcast({ type: 'round.closed', sessionId: SESSION_ID, roundId: id, status: 'SKIPPED', selectedMove: null, selectedSan: null })
      model.round.status = 'SKIPPED'
      model.round.candidates = []
      continue
    }

    model.round.status = 'CLOSED'
    broadcast({ type: 'round.closed', sessionId: SESSION_ID, roundId: id, status: 'CLOSED', selectedMove: null, selectedSan: null })
    const best = [...candidates].sort((a, b) => b.submissionCount - a.submissionCount)[0] ?? { canonicalUci: options[0], san: sanOf(options[0]) }
    model.round.selectedMove = best.canonicalUci
    model.round.status = 'SUBMITTING'
    setStatus('MOVE_SUBMITTING')
    broadcast({ type: 'round.closed', sessionId: SESSION_ID, roundId: id, status: 'SUBMITTING', selectedMove: best.canonicalUci, selectedSan: best.san })
    await sleep(900)
    apply(best.canonicalUci)
    model.round.status = 'CONFIRMED'
    log(`bot plays ${best.san}`)
    broadcast({ type: 'round.closed', sessionId: SESSION_ID, roundId: id, status: 'CONFIRMED', selectedMove: best.canonicalUci, selectedSan: best.san })
    broadcast({ type: 'move.confirmed', sessionId: SESSION_ID, gameId: uuid(1), roundId: id, moveUci: best.canonicalUci, moveSan: best.san, fen: model.fen })
    gameState()
    setStatus('STREAMER_TURN')
  }
  if (!model.stopped) setStatus('COMPLETED')
}

const sessionBody = () => ({
  session: {
    id: SESSION_ID, streamerUserId: USER.id, youtubeBroadcastId: null, youtubeBroadcastTitle: 'Chess with chat \u2014 Sunday night', mode: 'DEMOCRACY', status: model.status,
    settings: { roundDurationSeconds: ROUND_SECONDS, gracePeriodSeconds: 5, tieBreak: 'RANDOM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50 },
    createdAt: '2026-11-07T10:00:00.000Z', startedAt: new Date(Date.now() - 42 * 60_000).toISOString(), endedAt: null,
  },
  game: model.status === 'WAITING_FOR_LICHESS_CHALLENGE' ? null : { id: uuid(1), platformGameId: 'demo1234', botColor: 'black', currentFen: model.fen, status: 'ACTIVE', moveList: replayMoves(null, model.moves).san },
  round: model.round && { id: model.round.id, ply: model.round.ply, mode: 'DEMOCRACY', status: model.round.status, opensAt: model.round.opensAt, closesAt: model.round.closesAt, selectedMove: model.round.selectedMove, extended: model.round.extended, candidates: model.round.candidates, totalSubmissions: model.round.candidates.reduce((n, c) => n + c.submissionCount, 0) },
})

function route(req: IncomingMessage, res: ServerResponse) {
  const send = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
  const url = req.url ?? ''
  if (req.method === 'GET' && url === '/api/auth/me') return send(200, { user: USER })
  if (req.method === 'GET' && url === `/api/sessions/${SESSION_ID}`) return send(200, sessionBody())
  const control = /^\/api\/sessions\/([^/]+)\/(pause|resume|stop)$/.exec(url)
  if (req.method === 'POST' && control) {
    if (control[2] === 'pause') { model.paused = true; setStatus('PAUSED') }
    if (control[2] === 'resume') { model.paused = false; setStatus(model.round?.status === 'OPEN' ? 'AUDIENCE_TURN' : 'STREAMER_TURN') }
    if (control[2] === 'stop') { model.stopped = true; setStatus('ABORTED') }
    return send(200, { session: { id: SESSION_ID, status: model.status, mode: 'DEMOCRACY' } })
  }
  if (req.method === 'POST' && url === '/__drop') { sockets.forEach((s) => s.terminate()); log('dropped every WebSocket'); return send(200, { dropped: true }) }
  if (req.method === 'POST' && url === '/__streamer-moves-early') { skipRound = true; return send(200, { ok: true }) }
  send(404, { message: 'not found' })
}

const server = createServer(route)
server.on('upgrade', (req, socket, head) => {
  if (req.url?.startsWith('/ws')) wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws))
  else socket.destroy()
})
wss.on('connection', (ws) => {
  sockets.add(ws)
  ws.on('close', () => sockets.delete(ws))
  ws.on('message', (d) => {
    const msg = JSON.parse(d.toString())
    if (msg.event === 'subscribe') ws.send(JSON.stringify({ event: 'subscribed', data: { sessionId: msg.data.sessionId } }))
  })
})
server.listen(PORT, () => {
  log(`listening on http://localhost:${PORT}`)
  log(`dashboard: http://localhost:3000/dashboard/${SESSION_ID}   (run the web dev server with VITE_API_TARGET=http://localhost:${PORT})`)
  log('cut the connection:   curl -X POST localhost:' + PORT + '/__drop')
  log('streamer moves early: curl -X POST localhost:' + PORT + '/__streamer-moves-early')
  setTimeout(() => void play(), Number(process.env.START_DELAY_MS ?? 4000))
})
