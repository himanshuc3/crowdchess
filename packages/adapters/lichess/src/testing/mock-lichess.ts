import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface MockLichessOptions {
  botId?: string
  token?: string
}

interface MockGame {
  id: string
  white: { id: string; name: string }
  black: { id: string; name: string }
  initialFen: string
  moves: string[]
  status: string
  winner?: 'white' | 'black'
  streams: Set<ServerResponse>
}

interface MockChallenge {
  id: string
  challenger: { id: string; name: string }
  variant: string
  resolved: boolean
}

/**
 * A small in-process stand-in for the Lichess Bot API, speaking the same NDJSON streams.
 *
 * It tracks games (move list, status), pushes events to connected streams, and lets tests inject
 * failures and dropped connections. It does not check chess legality; it only enforces whose
 * turn it is, as Lichess does. Used by this package's tests and by the API's game-loop tests.
 */
export class MockLichess {
  readonly botId: string
  readonly token: string
  readonly games = new Map<string, MockGame>()
  /** Every move the bot has played through the API, in order: `${gameId}:${uci}`. */
  readonly botMoves: string[] = []
  readonly accepted: string[] = []
  readonly declined: string[] = []
  /** Number of times each stream path has been opened. */
  readonly connections = new Map<string, number>()
  /** When true, moves are accepted but not announced on the game stream until `emitState` is called. */
  suppressStatePush = false
  /** Which colour the bot gets in games created by accepting a challenge. */
  botColorOnAccept: 'white' | 'black' = 'black'

  private readonly challenges = new Map<string, MockChallenge>()
  private readonly eventStreams = new Set<ServerResponse>()
  private readonly failures: { status: number; headers?: Record<string, string>; path?: RegExp }[] = []
  private server!: Server

  private constructor(options: MockLichessOptions) {
    this.botId = options.botId ?? 'crowdchessbot'
    this.token = options.token ?? 'test-token'
  }

  static async start(options: MockLichessOptions = {}): Promise<MockLichess> {
    const mock = new MockLichess(options)
    mock.server = createServer((req, res) => void mock.handle(req, res))
    await new Promise<void>((resolve) => mock.server.listen(0, '127.0.0.1', resolve))
    return mock
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  async close(): Promise<void> {
    this.dropStreams()
    this.server.closeAllConnections()
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }

  // ─── Test controls ───

  /** Makes the next `count` matching requests answer with `status` instead of working. */
  failNext(count: number, status: number, options: { headers?: Record<string, string>; path?: RegExp } = {}): void {
    for (let i = 0; i < count; i++) this.failures.push({ status, ...options })
  }

  /** Game streams currently open (clients following a game). Zero once everything has detached. */
  get openGameStreams(): number {
    let n = 0
    for (const g of this.games.values()) n += g.streams.size
    return n
  }

  /** Event streams currently open (the bot listening for challenges). */
  get openEventStreams(): number {
    return this.eventStreams.size
  }

  /** Forgets all games, challenges and history, and closes every stream, ready for a new test. */
  reset(): void {
    this.dropStreams()
    this.games.clear()
    this.challenges.clear()
    this.botMoves.length = 0
    this.accepted.length = 0
    this.declined.length = 0
    this.connections.clear()
    this.failures.length = 0
    this.suppressStatePush = false
    this.botColorOnAccept = 'black'
  }

  /** Removes any failures queued by `failNext` that have not fired yet. */
  clearFailures(): void {
    this.failures.length = 0
  }

  /** Closes every open stream, as a network drop would. */
  dropStreams(): void {
    for (const res of this.eventStreams) res.destroy()
    this.eventStreams.clear()
    for (const game of this.games.values()) {
      for (const res of game.streams) res.destroy()
      game.streams.clear()
    }
  }

  /** The streamer challenges the bot. Delivered to the event stream, or on connect if none is open. */
  sendChallenge(id: string, challenger = { id: 'streamer', name: 'Streamer' }, variant = 'standard'): void {
    this.challenges.set(id, { id, challenger, variant, resolved: false })
    this.pushEvent(challengeEvent(this.challenges.get(id)!))
  }

  /** Starts a game: the streamer is White, the bot is Black unless told otherwise. */
  startGame(
    gameId: string,
    options: { streamerId?: string; botColor?: 'white' | 'black'; initialFen?: string; moves?: string[] } = {},
  ): void {
    const streamer = { id: options.streamerId ?? 'streamer', name: options.streamerId ?? 'Streamer' }
    const bot = { id: this.botId, name: this.botId }
    const botColor = options.botColor ?? 'black'
    this.games.set(gameId, {
      id: gameId,
      white: botColor === 'white' ? bot : streamer,
      black: botColor === 'white' ? streamer : bot,
      initialFen: options.initialFen ?? 'startpos',
      moves: options.moves ?? [],
      status: 'started',
      streams: new Set(),
    })
    this.pushEvent({ type: 'gameStart', game: { gameId, id: gameId, fullId: `${gameId}abcd` } })
  }

  /**
   * Announces the game's current state on its stream, or `moves` if given (e.g. a repeat of an
   * earlier state, as Lichess sends for draw offers).
   */
  emitState(gameId: string, moves?: string[]): void {
    const game = this.mustGame(gameId)
    const state = this.stateOf(game)
    const payload = moves ? { ...state, moves: moves.join(' ') } : state
    for (const res of game.streams) res.write(`${JSON.stringify(payload)}\n`)
  }

  /** The streamer (the non-bot side) plays a move. */
  playStreamerMove(gameId: string, uci: string): void {
    const game = this.mustGame(gameId)
    if (this.sideToMove(game) === this.botSide(game)) throw new Error('It is the bot’s turn')
    game.moves.push(uci)
    this.pushGameState(game)
  }

  /** Ends the game and tells both streams. */
  finishGame(gameId: string, status: string, winner?: 'white' | 'black'): void {
    const game = this.mustGame(gameId)
    game.status = status
    game.winner = winner
    this.pushGameState(game)
    for (const res of game.streams) res.end()
    game.streams.clear()
    this.pushEvent({ type: 'gameFinish', game: { gameId, id: gameId } })
  }

  botSide(game: MockGame): 'white' | 'black' {
    return game.white.id === this.botId ? 'white' : 'black'
  }

  sideToMove(game: MockGame): 'white' | 'black' {
    return game.moves.length % 2 === 0 ? 'white' : 'black'
  }

  // ─── Internals ───

  private mustGame(gameId: string): MockGame {
    const game = this.games.get(gameId)
    if (!game) throw new Error(`No mock game ${gameId}`)
    return game
  }

  private pushEvent(event: unknown): void {
    for (const res of this.eventStreams) res.write(`${JSON.stringify(event)}\n`)
  }

  private gameFull(game: MockGame) {
    return {
      type: 'gameFull',
      id: game.id,
      variant: { key: 'standard' },
      white: game.white,
      black: game.black,
      initialFen: game.initialFen,
      state: this.stateOf(game),
    }
  }

  private stateOf(game: MockGame) {
    return {
      type: 'gameState',
      moves: game.moves.join(' '),
      wtime: 300000,
      btime: 300000,
      status: game.status,
      ...(game.winner ? { winner: game.winner } : {}),
    }
  }

  private pushGameState(game: MockGame): void {
    if (this.suppressStatePush) return
    for (const res of game.streams) res.write(`${JSON.stringify(this.stateOf(game))}\n`)
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0]
    const reply = (status: number, body: unknown = { ok: true }, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      res.end(JSON.stringify(body))
    }

    if (req.headers.authorization !== `Bearer ${this.token}`) return reply(401, { error: 'No such token' })

    const failureIndex = this.failures.findIndex((f) => !f.path || f.path.test(path))
    if (failureIndex >= 0) {
      const [failure] = this.failures.splice(failureIndex, 1)
      return reply(failure.status, { error: `injected ${failure.status}` }, failure.headers)
    }

    let match: RegExpMatchArray | null

    if (req.method === 'GET' && path === '/api/account') {
      return reply(200, { id: this.botId, username: this.botId, title: 'BOT' })
    }

    if (req.method === 'GET' && path === '/api/stream/event') {
      this.connections.set(path, (this.connections.get(path) ?? 0) + 1)
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      this.eventStreams.add(res)
      res.on('close', () => this.eventStreams.delete(res))
      // Lichess replays pending challenges and ongoing games when the stream opens.
      for (const c of this.challenges.values()) if (!c.resolved) res.write(`${JSON.stringify(challengeEvent(c))}\n`)
      for (const g of this.games.values()) {
        if (g.status === 'started') res.write(`${JSON.stringify({ type: 'gameStart', game: { gameId: g.id, id: g.id } })}\n`)
      }
      res.write('\n') // keep-alive style blank line
      return
    }

    if ((match = path.match(/^\/api\/bot\/game\/stream\/([^/]+)$/)) && req.method === 'GET') {
      const game = this.games.get(match[1])
      if (!game) return reply(404, { error: 'Not found' })
      this.connections.set(path, (this.connections.get(path) ?? 0) + 1)
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      res.write(`${JSON.stringify(this.gameFull(game))}\n`)
      if (game.status !== 'started') return void res.end()
      game.streams.add(res)
      res.on('close', () => game.streams.delete(res))
      return
    }

    if ((match = path.match(/^\/api\/challenge\/([^/]+)\/(accept|decline)$/)) && req.method === 'POST') {
      const challenge = this.challenges.get(match[1])
      if (!challenge || challenge.resolved) return reply(404, { error: 'Challenge not found' })
      challenge.resolved = true
      if (match[2] === 'accept') {
        this.accepted.push(challenge.id)
        // Lichess creates the game with the challenge id as the game id.
        this.startGame(challenge.id, { streamerId: challenge.challenger.id, botColor: this.botColorOnAccept })
      } else {
        this.declined.push(challenge.id)
      }
      return reply(200)
    }

    if ((match = path.match(/^\/api\/bot\/game\/([^/]+)\/move\/([^/]+)$/)) && req.method === 'POST') {
      const game = this.games.get(match[1])
      if (!game) return reply(404, { error: 'Not found' })
      const uci = decodeURIComponent(match[2])
      if (game.status !== 'started') return reply(400, { error: 'Game is over' })
      if (this.sideToMove(game) !== this.botSide(game)) return reply(400, { error: 'Not your turn' })
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return reply(400, { error: 'Invalid move' })
      game.moves.push(uci)
      this.botMoves.push(`${game.id}:${uci}`)
      this.pushGameState(game)
      return reply(200)
    }

    if ((match = path.match(/^\/api\/bot\/game\/([^/]+)\/(resign|abort)$/)) && req.method === 'POST') {
      const game = this.games.get(match[1])
      if (!game) return reply(404, { error: 'Not found' })
      if (match[2] === 'resign') {
        this.finishGame(game.id, 'resign', this.botSide(game) === 'white' ? 'black' : 'white')
      } else {
        this.finishGame(game.id, 'aborted')
      }
      return reply(200)
    }

    return reply(404, { error: `No mock route for ${req.method} ${path}` })
  }
}

function challengeEvent(c: MockChallenge) {
  return {
    type: 'challenge',
    challenge: {
      id: c.id,
      status: 'created',
      challenger: c.challenger,
      rated: false,
      variant: { key: c.variant },
      speed: 'blitz',
      color: 'white',
    },
  }
}
