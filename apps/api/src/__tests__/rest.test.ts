import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import request from 'supertest'
import {
  CreateSessionResponseSchema,
  GetSessionResponseSchema,
  MeResponseSchema,
  PauseSessionResponseSchema,
  StartSessionResponseSchema,
  StopSessionResponseSchema,
} from '@crowdchess/contracts'
import { PrismaService } from '../prisma/prisma.service.js'
import { idleLichessAdapter, productionConfig, startTestApp, testConfig, type TestApp } from './test-app.js'

let server: TestApp
const http = () => request(server.url)

beforeAll(async () => {
  server = await startTestApp({ rateLimits: { auth: { limit: 1000, windowMs: 60_000 } } }) // many sign-ins from one address
})
afterAll(async () => {
  await server.close()
})

async function login(name = 'Streamer') {
  const res = await http().post('/api/auth/dev-login').send({ displayName: name, lichessUsername: 'streamer' }).expect(200)
  return { token: res.body.token as string, userId: res.body.user.id as string }
}
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

async function newSession(token: string, body: object = { mode: 'DEMOCRACY' }) {
  const res = await http().post('/api/sessions').set(bearer(token)).send(body).expect(201)
  return CreateSessionResponseSchema.parse(res.body).session
}

describe('auth', () => {
  it('dev-login returns a token, sets an HttpOnly cookie, and /me works with either', async () => {
    const res = await http().post('/api/auth/dev-login').send({ displayName: 'Ada' }).expect(200)
    expect(res.body.user.displayName).toBe('Ada')
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]
    expect(cookie).toMatch(/cc_session=/)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Lax/i)

    await http().get('/api/auth/me').set(bearer(res.body.token)).expect(200).expect((r) => expect(r.body.user.displayName).toBe('Ada'))
    await http().get('/api/auth/me').set('Cookie', cookie.split(';')[0]).expect(200)
  })

  it('validates the dev-login body', async () => {
    await http().post('/api/auth/dev-login').send({}).expect(400)
    await http().post('/api/auth/dev-login').send({ displayName: '   ' }).expect(400)
  })

  it('does not exist in production, even with ALLOW_DEV_LOGIN=true', async () => {
    const prod = await startTestApp({ config: productionConfig({ ALLOW_DEV_LOGIN: 'true' }), orchestrator: { adapter: idleLichessAdapter } })
    try {
      await request(prod.url).post('/api/auth/dev-login').send({ displayName: 'x' }).expect(404)
    } finally {
      await prod.close()
    }
  })

  it('does not exist unless ALLOW_DEV_LOGIN=true', async () => {
    const off = await startTestApp({ config: testConfig({ ALLOW_DEV_LOGIN: undefined }) })
    try {
      await request(off.url).post('/api/auth/dev-login').send({ displayName: 'x' }).expect(404)
    } finally {
      await off.close()
    }
  })

  it('takes an optional Lichess username as verified, and /me reports it', async () => {
    const plain = await http().post('/api/auth/dev-login').send({ displayName: 'Plain' }).expect(200)
    expect(plain.body.user.lichessUsername).toBeNull()
    const res = await http().post('/api/auth/dev-login').send({ displayName: 'Magnus', lichessUsername: 'DrNykterstein' }).expect(200)
    const me = MeResponseSchema.parse((await http().get('/api/auth/me').set(bearer(res.body.token)).expect(200)).body)
    expect(me.user).toEqual({ id: res.body.user.id, displayName: 'Magnus', lichessUsername: 'DrNykterstein' })
    const stored = await server.app.get(PrismaService).user.findUniqueOrThrow({ where: { id: me.user.id } })
    expect(stored).toMatchObject({ lichessUserId: 'drnykterstein', lichessUsername: 'DrNykterstein', googleSub: null })
    expect(stored.lichessVerifiedAt).toBeInstanceOf(Date)
    await http().post('/api/auth/dev-login').send({ displayName: 'x', lichessUsername: 'not a name!' }).expect(400)
  })

  it('protects every session and YouTube route', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    await http().get('/api/auth/me').expect(401)
    await http().post('/api/sessions').send({ mode: 'DEMOCRACY' }).expect(401)
    await http().get('/api/sessions').expect(401)
    await http().get(`/api/sessions/${id}`).expect(401)
    for (const action of ['start', 'pause', 'stop']) await http().post(`/api/sessions/${id}/${action}`).expect(401)
    await http().delete(`/api/sessions/${id}`).expect(401)
    await http().post('/api/youtube/connect').expect(401)
    await http().get('/api/youtube/callback?code=a&state=b').expect(401)
    await http().get('/api/youtube/broadcasts').expect(401)
    await http().get('/api/sessions').set(bearer('not-a-token')).expect(401)
  })
})

describe('health', () => {
  it('reports PostgreSQL and Redis without authentication', async () => {
    const res = await http().get('/api/health').expect(200)
    expect(res.body).toMatchObject({ status: 'ok', postgres: { ok: true }, redis: { ok: true } })
  })
})

describe('POST /api/sessions', () => {
  it('creates a DRAFT session with defaulted settings, matching the contract', async () => {
    const { token, userId } = await login()
    const session = await newSession(token, { mode: 'BATTLE_ROYALE', settings: { roundDurationSeconds: 45 } })
    expect(session).toMatchObject({ status: 'DRAFT', mode: 'BATTLE_ROYALE' })
    expect(session.settings).toMatchObject({ roundDurationSeconds: 45, gracePeriodSeconds: 5, tieBreak: 'RANDOM' })
    const detail = await http().get(`/api/sessions/${session.id}`).set(bearer(token)).expect(200)
    expect(detail.body.session.streamerUserId).toBe(userId)
  })

  it.each([
    ['unknown mode', { mode: 'ANARCHY' }],
    ['missing mode', {}],
    ['negative duration', { mode: 'CHAOS', settings: { roundDurationSeconds: -5 } }],
    ['non-integer duration', { mode: 'CHAOS', settings: { roundDurationSeconds: 1.5 } }],
    ['bad tie-break', { mode: 'CHAOS', settings: { tieBreak: 'COIN' } }],
  ])('rejects %s with 400 and field-level issues', async (_name, body) => {
    const { token } = await login()
    const res = await http().post('/api/sessions').set(bearer(token)).send(body).expect(400)
    expect(res.body.message).toBe('Validation failed')
    expect(res.body.issues.length).toBeGreaterThan(0)
  })

  it('does not echo submitted values back in validation errors', async () => {
    const { token } = await login()
    const res = await http().post('/api/sessions').set(bearer(token)).send({ mode: 'sekrit-value-123' }).expect(400)
    expect(JSON.stringify(res.body)).not.toContain('sekrit-value-123')
  })

  it('needs a verified Lichess account, and fills it in itself', async () => {
    const unverified = await http().post('/api/auth/dev-login').send({ displayName: 'New streamer' }).expect(200)
    const refused = await http().post('/api/sessions').set(bearer(unverified.body.token)).send({ mode: 'DEMOCRACY', settings: { streamerLichessUsername: 'anyone' } })
    expect(refused.status).toBe(409)
    expect(refused.body.message).toMatch(/Verify your Lichess account first/)
    const { token } = await login() // verified as "streamer"
    const session = await newSession(token, { mode: 'DEMOCRACY', settings: { streamerLichessUsername: 'someone_else' } })
    expect(session.settings.streamerLichessUsername).toBe('streamer')
  })

  it('starts with the account verified now, if the streamer verified another one after creating', async () => {
    const { token, userId } = await login()
    const session = await newSession(token)
    await server.app.get(PrismaService).user.update({ where: { id: userId }, data: { lichessUserId: 'new_account', lichessUsername: 'New_Account' } })
    await http().post(`/api/sessions/${session.id}/start`).set(bearer(token)).expect(200)
    const detail = await http().get(`/api/sessions/${session.id}`).set(bearer(token)).expect(200)
    expect(detail.body.session.settings.streamerLichessUsername).toBe('New_Account')
  })
})

describe('validation messages', () => {
  it('say what the limit really is: a positive number is "greater than 0", not "at least 0"', async () => {
    const { token } = await login()
    for (const bad of [-5, 0]) {
      const res = await http().post('/api/sessions').set(bearer(token)).send({ mode: 'DEMOCRACY', settings: { roundDurationSeconds: bad } }).expect(400)
      expect(res.body.issues).toEqual([{ path: 'settings.roundDurationSeconds', message: 'Must be greater than 0' }])
    }
  })
})

describe('GET /api/sessions', () => {
  it('lists only the caller’s sessions, newest first', async () => {
    const a = await login('A')
    const b = await login('B')
    const first = await newSession(a.token)
    const second = await newSession(a.token, { mode: 'CHAOS' })
    await newSession(b.token)

    const res = await http().get('/api/sessions').set(bearer(a.token)).expect(200)
    expect(res.body.sessions.map((s: { id: string }) => s.id)).toEqual([second.id, first.id])
  })

  it('returns session, game and round for a session', async () => {
    const { token } = await login()
    const { id } = await newSession(token)
    const res = await http().get(`/api/sessions/${id}`).set(bearer(token)).expect(200)
    const parsed = GetSessionResponseSchema.parse(res.body)
    expect(parsed.session.id).toBe(id)
    expect(parsed.game).toBeNull()
    expect(parsed.round).toBeNull()
  })

  it('includes the latest game and round when they exist', async () => {
    const { token } = await login()
    const { id } = await newSession(token)
    const prisma = server.app.get(PrismaService)
    const game = await prisma.game.create({ data: { sessionId: id, platformGameId: 'abc12345' } })
    await prisma.round.create({ data: { gameId: game.id, ply: 1, mode: 'DEMOCRACY', status: 'OPEN', opensAt: new Date() } })
    const res = await http().get(`/api/sessions/${id}`).set(bearer(token)).expect(200)
    const parsed = GetSessionResponseSchema.parse(res.body)
    expect(parsed.game).toMatchObject({ platformGameId: 'abc12345', botColor: 'black' })
    expect(parsed.round).toMatchObject({ ply: 1, status: 'OPEN' })
  })

  it('returns 404 for a nonexistent session and for someone else’s (indistinguishable)', async () => {
    const a = await login('A')
    const b = await login('B')
    const { id } = await newSession(a.token)
    await http().get(`/api/sessions/${id}`).set(bearer(b.token)).expect(404)
    await http().get('/api/sessions/22222222-2222-4222-8222-222222222222').set(bearer(a.token)).expect(404)
    await http().post(`/api/sessions/${id}/start`).set(bearer(b.token)).expect(404)
    await http().delete(`/api/sessions/${id}`).set(bearer(b.token)).expect(404)
    // …and the owner's session is untouched.
    const own = await http().get(`/api/sessions/${id}`).set(bearer(a.token)).expect(200)
    expect(own.body.session.status).toBe('DRAFT')
  })

  it('rejects a malformed session id with 400', async () => {
    const { token } = await login()
    await http().get('/api/sessions/not-a-uuid').set(bearer(token)).expect(400)
  })
})

describe('GET /api/sessions/:id: live detail for resynchronising a dashboard', () => {
  async function seed(token: string, moves: string[] | null, roundJson: object | null = null) {
    const { id } = await newSession(token)
    const prisma = server.app.get(PrismaService)
    const game = await prisma.game.create({ data: { sessionId: id, platformGameId: 'abc12345' } })
    if (moves) await prisma.gameEvent.create({ data: { gameId: game.id, eventType: 'GAME_STATE', payloadJson: { moves, status: 'started' } } })
    const round = await prisma.round.create({
      data: { gameId: game.id, ply: moves?.length ?? 0, mode: 'DEMOCRACY', status: 'OPEN', opensAt: new Date(), closesAt: new Date(Date.now() + 20_000), resultJson: roundJson ?? undefined },
    })
    return { id, round, prisma }
  }

  it('includes the move list in standard notation', async () => {
    const { token } = await login()
    const { id } = await seed(token, ['e2e4', 'e7e5', 'g1f3'])
    const res = await http().get(`/api/sessions/${id}`).set(bearer(token)).expect(200)
    expect(res.body.game.moveList).toEqual(['e4', 'e5', 'Nf3'])
    expect(GetSessionResponseSchema.parse(res.body).game?.moveList).toEqual(['e4', 'e5', 'Nf3'])
  })

  it('has an empty move list before any move, and when the stored moves do not replay from the standard start', async () => {
    const { token } = await login()
    const fresh = await seed(token, null)
    expect((await http().get(`/api/sessions/${fresh.id}`).set(bearer(token)).expect(200)).body.game.moveList).toEqual([])
    const odd = await seed(token, ['e2e5'])
    expect((await http().get(`/api/sessions/${odd.id}`).set(bearer(token)).expect(200)).body.game.moveList).toEqual([])
  })

  it('uses the latest position Lichess reported', async () => {
    const { token } = await login()
    const { id, prisma } = await seed(token, ['e2e4'])
    const game = await prisma.game.findFirstOrThrow({ where: { sessionId: id } })
    await new Promise((r) => setTimeout(r, 5))
    await prisma.gameEvent.create({ data: { gameId: game.id, eventType: 'GAME_STATE', payloadJson: { moves: ['e2e4', 'c7c5'], status: 'started' } } })
    expect((await http().get(`/api/sessions/${id}`).set(bearer(token)).expect(200)).body.game.moveList).toEqual(['e4', 'c5'])
  })

  it('includes the round’s candidates, one per move, in the order first proposed, with how many back each', async () => {
    const { token } = await login()
    const { id, round, prisma } = await seed(token, ['e2e4'])
    const row = (viewerId: string, uci: string, san: string, valid = true) => prisma.moveCandidate.create({ data: { roundId: round.id, viewerId, canonicalUci: uci, san, valid } })
    await row('a', 'e7e5', 'e5')
    await new Promise((r) => setTimeout(r, 5))
    await row('b', 'g8f6', 'Nf6')
    await row('c', 'g8f6', 'Nf6')
    await row('d', 'c7c5', 'c5', false) // abandoned: does not count

    const res = await http().get(`/api/sessions/${id}`).set(bearer(token)).expect(200)
    const parsed = GetSessionResponseSchema.parse(res.body)
    expect(parsed.round?.candidates.map((c) => [c.san, c.submissionCount])).toEqual([['e5', 1], ['Nf6', 2]])
    expect(parsed.round?.totalSubmissions).toBe(3)
    expect(parsed.round?.extended).toBe(false)
  })

  it('says whether the round was extended', async () => {
    const { token } = await login()
    const { id } = await seed(token, ['e2e4'], { extended: true, extendedByMs: 5000 })
    expect((await http().get(`/api/sessions/${id}`).set(bearer(token)).expect(200)).body.round.extended).toBe(true)
  })

  it('has an empty candidate list for a round nobody has proposed in', async () => {
    const { token } = await login()
    const { id } = await seed(token, ['e2e4'])
    const res = await http().get(`/api/sessions/${id}`).set(bearer(token)).expect(200)
    expect(res.body.round).toMatchObject({ candidates: [], totalSubmissions: 0 })
  })
})

describe('session controls', () => {
  it('start moves DRAFT to CONNECTING_YOUTUBE, then on to waiting for a Lichess challenge', async () => {
    const { token } = await login()
    const { id } = await newSession(token)
    const res = await http().post(`/api/sessions/${id}/start`).set(bearer(token)).expect(200)
    expect(StartSessionResponseSchema.parse(res.body).session.status).toBe('CONNECTING_YOUTUBE')

    // The game loop takes the next setup step by itself (there is no YouTube step yet in Phase 1).
    const prisma = server.app.get(PrismaService)
    await vi.waitFor(async () => {
      const rows = await prisma.sessionTransition.findMany({ where: { sessionId: id }, orderBy: { id: 'asc' } })
      expect(rows.map((r) => [r.fromStatus, r.toStatus, r.event])).toEqual([
        ['DRAFT', 'CONNECTING_YOUTUBE', 'START'],
        ['CONNECTING_YOUTUBE', 'WAITING_FOR_LICHESS_CHALLENGE', 'YOUTUBE_CONNECTED'],
      ])
    })
  })

  it('pause and stop follow the state machine', async () => {
    const { token } = await login()
    const { id } = await newSession(token)
    await http().post(`/api/sessions/${id}/start`).set(bearer(token)).expect(200)

    const paused = await http().post(`/api/sessions/${id}/pause`).set(bearer(token)).expect(200)
    expect(PauseSessionResponseSchema.parse(paused.body).session.status).toBe('PAUSED')

    const stopped = await http().post(`/api/sessions/${id}/stop`).set(bearer(token)).expect(200)
    expect(StopSessionResponseSchema.parse(stopped.body).session.status).toBe('ABORTED')
    const detail = await http().get(`/api/sessions/${id}`).set(bearer(token)).expect(200)
    expect(detail.body.session.endedAt).not.toBeNull()
  })

  it('answers 409 with a reason for transitions the state machine forbids', async () => {
    const { token } = await login()
    const { id } = await newSession(token)
    const pause = await http().post(`/api/sessions/${id}/pause`).set(bearer(token)).expect(409)
    expect(pause.body.message).toMatch(/DRAFT/)
    await http().post(`/api/sessions/${id}/start`).set(bearer(token)).expect(200)
    await http().post(`/api/sessions/${id}/start`).set(bearer(token)).expect(409)
    await http().post(`/api/sessions/${id}/stop`).set(bearer(token)).expect(200)
    await http().post(`/api/sessions/${id}/stop`).set(bearer(token)).expect(409) // already terminal
  })
})

describe('DELETE /api/sessions/:id', () => {
  it('deletes a DRAFT session', async () => {
    const { token } = await login()
    const { id } = await newSession(token)
    await http().delete(`/api/sessions/${id}`).set(bearer(token)).expect(204)
    await http().get(`/api/sessions/${id}`).set(bearer(token)).expect(404)
  })

  it('deletes a finished session but refuses a running one', async () => {
    const { token } = await login()
    const running = await newSession(token)
    await http().post(`/api/sessions/${running.id}/start`).set(bearer(token)).expect(200)
    await http().delete(`/api/sessions/${running.id}`).set(bearer(token)).expect(409)
    await http().post(`/api/sessions/${running.id}/stop`).set(bearer(token)).expect(200)
    await http().delete(`/api/sessions/${running.id}`).set(bearer(token)).expect(204)
  })
})

describe('racing the game loop', () => {
  it('pausing immediately after starting is never rejected, and resuming still reaches the Lichess wait', async () => {
    const { token } = await login()
    for (let i = 0; i < 8; i++) {
      const { id } = await newSession(token)
      await http().post(`/api/sessions/${id}/start`).set(bearer(token)).expect(200)
      await http().post(`/api/sessions/${id}/pause`).set(bearer(token)).expect(200) // no 409 from the loop's own step
      const resumed = await http().post(`/api/sessions/${id}/resume`).set(bearer(token)).expect(200)
      expect(['CONNECTING_YOUTUBE', 'WAITING_FOR_LICHESS_CHALLENGE']).toContain(resumed.body.session.status)
      // Whichever step the pause interrupted, setup carries on to waiting for a challenge.
      await vi.waitFor(async () => {
        const res = await http().get(`/api/sessions/${id}`).set(bearer(token))
        expect(res.body.session.status).toBe('WAITING_FOR_LICHESS_CHALLENGE')
      })
    }
  })

  it('resuming a session that was paused before the setup step ran carries on to waiting for Lichess', async () => {
    const { token } = await login()
    const { id } = await newSession(token)
    // As if PAUSE had beaten the loop's own YOUTUBE_CONNECTED step.
    await server.app.get(PrismaService).session.update({
      where: { id },
      data: { status: 'PAUSED', pausedFrom: 'CONNECTING_YOUTUBE' },
    })

    const resumed = await http().post(`/api/sessions/${id}/resume`).set(bearer(token)).expect(200)
    expect(resumed.body.session.status).toBe('CONNECTING_YOUTUBE')
    await vi.waitFor(async () => {
      const res = await http().get(`/api/sessions/${id}`).set(bearer(token))
      expect(res.body.session.status).toBe('WAITING_FOR_LICHESS_CHALLENGE')
    })
  })
})
