import { describe, expect, it, vi } from 'vitest'
import { ApiError, createApiClient } from './client'

const SESSION = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  streamerUserId: '550e8400-e29b-41d4-a716-446655440099',
  youtubeBroadcastId: null,
  youtubeBroadcastTitle: null,
  mode: 'DEMOCRACY',
  status: 'DRAFT',
  settings: { roundDurationSeconds: 20, gracePeriodSeconds: 5, tieBreak: 'RANDOM', noProposalBehavior: 'SKIP', maxCandidatesPerRound: 50 },
  createdAt: '2026-11-07T10:00:00.000Z',
  startedAt: null,
  endedAt: null,
}

function clientWith(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => respond(String(url), init ?? {}))
  return { client: createApiClient({ fetch: fetchMock as unknown as typeof fetch }), fetchMock }
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

describe('requests', () => {
  it('sends the session cookie and asks for JSON', async () => {
    const { client, fetchMock } = clientWith(() => json(200, { session: SESSION, game: null, round: null }))
    await client.getSession(SESSION.id)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`/api/sessions/${SESSION.id}`)
    expect(init?.credentials).toBe('include')
    expect((init?.headers as Record<string, string>).Accept).toBe('application/json')
  })

  it('sends JSON bodies with a content type', async () => {
    const { client, fetchMock } = clientWith(() => json(201, { session: SESSION }))
    await client.createSession({ mode: 'DEMOCRACY' })
    const init = fetchMock.mock.calls[0][1]!
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ mode: 'DEMOCRACY' })
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })

  it('maps each session action to its endpoint', async () => {
    const { client, fetchMock } = clientWith(() => json(200, { session: { id: SESSION.id, status: 'PAUSED', mode: 'DEMOCRACY' } }))
    for (const action of ['start', 'pause', 'resume', 'stop'] as const) await client.controlSession(SESSION.id, action)
    expect(fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      `POST /api/sessions/${SESSION.id}/start`,
      `POST /api/sessions/${SESSION.id}/pause`,
      `POST /api/sessions/${SESSION.id}/resume`,
      `POST /api/sessions/${SESSION.id}/stop`,
    ])
  })

  it('prefixes a configured base URL', async () => {
    const fetchMock = vi.fn(async (_url: string) => json(200, { user: { id: SESSION.streamerUserId, displayName: 'Ada', lichessUsername: null } }))
    await createApiClient({ baseUrl: 'https://api.example', fetch: fetchMock as unknown as typeof fetch }).me()
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.example/api/auth/me')
  })
})

describe('responses', () => {
  it('returns data that matches the contract', async () => {
    const { client } = clientWith(() => json(200, { session: SESSION, game: null, round: null }))
    const data = await client.getSession(SESSION.id)
    expect(data.session.mode).toBe('DEMOCRACY')
    expect(data.game).toBeNull()
  })

  it('rejects a response that does not match the contract, with a message that gives nothing away', async () => {
    const { client } = clientWith(() => json(200, { session: { ...SESSION, mode: 'ANARCHY' }, secret: 'x' }))
    const err = await client.getSession(SESSION.id).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.message).toMatch(/does not understand/)
    expect(err.message).not.toContain('ANARCHY')
  })

  it('turns an error response into an ApiError with the status, message and field issues', async () => {
    const issues = [{ path: 'mode', message: 'Expected one of: DEMOCRACY, BATTLE_ROYALE, CHAOS' }]
    const { client } = clientWith(() => json(400, { statusCode: 400, message: 'Validation failed', issues }))
    const err = await client.createSession({ mode: 'DEMOCRACY' }).catch((e) => e)
    expect(err).toMatchObject({ status: 400, message: 'Validation failed', issues })
  })

  it('flags 401 as unauthorized', async () => {
    const { client } = clientWith(() => json(401, { message: 'Authentication required' }))
    const err = await client.me().catch((e) => e)
    expect(err.unauthorized).toBe(true)
  })

  it('copes with an error that has no JSON body', async () => {
    const { client } = clientWith(() => new Response('<html>Bad gateway</html>', { status: 502 }))
    const err = await client.getSession(SESSION.id).catch((e) => e)
    expect(err).toMatchObject({ status: 502, message: 'Request failed (502)' })
  })

  it('reports an unreachable server as status 0', async () => {
    const client = createApiClient({ fetch: (async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch })
    const err = await client.me().catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(0)
    expect(err.message).toMatch(/Could not reach the server/)
  })

  it('treats an empty success body as a mismatch rather than a crash', async () => {
    const { client } = clientWith(() => new Response('', { status: 200 }))
    await expect(client.me()).rejects.toThrow(/does not understand/)
  })
})
