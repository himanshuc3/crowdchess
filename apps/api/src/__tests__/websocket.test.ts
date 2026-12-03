import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import request from 'supertest'
import WebSocket from 'ws'
import { WSEventSchema } from '@crowdchess/contracts'
import { WS_CLOSE_FORBIDDEN_ORIGIN, WS_CLOSE_UNAUTHORIZED } from '../gateway/realtime.gateway.js'
import { EventBus } from '../events/event-bus.service.js'
import { AuditService } from '../security/audit.service.js'
import { startTestApp, testConfig, type TestApp } from './test-app.js'

const channel = `test:ws:${Date.now()}`
let a: TestApp
let b: TestApp // a second worker on the same Redis channel

beforeAll(async () => {
  a = await startTestApp({ eventChannel: channel })
  b = await startTestApp({ eventChannel: channel })
})
afterAll(async () => {
  await a.close()
  await b.close()
})

async function login(name: string) {
  const res = await request(a.url).post('/api/auth/dev-login').send({ displayName: name, lichessUsername: 'streamer' }).expect(200)
  return res.body.token as string
}
const withCookie = (token: string) => ({ Cookie: `cc_session=${token}` })

async function newSession(token: string) {
  const res = await request(a.url).post('/api/sessions').set('Authorization', `Bearer ${token}`).send({ mode: 'DEMOCRACY' }).expect(201)
  return res.body.session.id as string
}

/** A WebSocket with a message queue, so tests can await the Nth message without races. */
class Client {
  readonly messages: any[] = []
  private waiters: (() => void)[] = []
  closed?: { code: number }
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => {
      this.messages.push(JSON.parse(data.toString()))
      this.waiters.splice(0).forEach((w) => w())
    })
    ws.on('close', (code) => {
      this.closed = { code }
      this.waiters.splice(0).forEach((w) => w())
    })
  }
  static async connect(url: string, headers: Record<string, string> = {}): Promise<Client> {
    const ws = new WebSocket(url, { headers })
    const client = new Client(ws)
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
    })
    return client
  }
  send(event: string, data: unknown) {
    this.ws.send(JSON.stringify({ event, data }))
  }
  async next(predicate: (m: any) => boolean = () => true, timeoutMs = 3000): Promise<any> {
    const deadline = Date.now() + timeoutMs
    let seen = 0
    for (;;) {
      for (; seen < this.messages.length; seen++) if (predicate(this.messages[seen])) return this.messages[seen++]
      if (this.closed) throw new Error(`socket closed (${this.closed.code}) while waiting`)
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(`timed out; got ${JSON.stringify(this.messages)}`)
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, left)
        this.waiters.push(() => (clearTimeout(t), resolve()))
      })
    }
  }
  async waitClosed(): Promise<number> {
    await this.next(() => false, 2000).catch(() => {})
    return this.closed!.code
  }
  close() {
    this.ws.close()
  }
}

describe('connection auth', () => {
  it('closes a connection with no token using code 4401', async () => {
    const client = await Client.connect(a.wsUrl)
    expect(await client.waitClosed()).toBe(WS_CLOSE_UNAUTHORIZED)
  })

  it('closes a connection with a bad cookie', async () => {
    const client = await Client.connect(a.wsUrl, withCookie('garbage'))
    expect(await client.waitClosed()).toBe(WS_CLOSE_UNAUTHORIZED)
  })

  it('authenticates with the session cookie', async () => {
    const token = await login('ws-auth')
    const sessionId = await newSession(token)
    const client = await Client.connect(a.wsUrl, withCookie(token))
    client.send('subscribe', { sessionId })
    expect(await client.next((m) => m.event === 'subscribed')).toEqual({ event: 'subscribed', data: { sessionId } })
    client.close()
  })

  it('ignores a token in the query string (it would leak into proxy logs)', async () => {
    const token = await login('ws-query')
    const client = await Client.connect(`${a.wsUrl}?token=${token}`)
    expect(await client.waitClosed()).toBe(WS_CLOSE_UNAUTHORIZED)
  })
})

describe('origin check', () => {
  it('refuses a page from another site, even with a valid cookie, and audits it', async () => {
    const token = await login('ws-evil')
    const spy = vi.spyOn(a.app.get(AuditService), 'record')
    const client = await Client.connect(a.wsUrl, { ...withCookie(token), Origin: 'https://evil.example' })
    expect(await client.waitClosed()).toBe(WS_CLOSE_FORBIDDEN_ORIGIN)
    expect(spy).toHaveBeenCalledWith('ws.origin_blocked', { origin: 'https://evil.example' })
    spy.mockRestore()
  })

  it('accepts the dashboard’s own origin (with or without a trailing slash in the config)', async () => {
    const token = await login('ws-own')
    const sessionId = await newSession(token)
    const client = await Client.connect(a.wsUrl, { ...withCookie(token), Origin: 'http://localhost:3000' })
    client.send('subscribe', { sessionId })
    await client.next((m) => m.event === 'subscribed')
    client.close()
    const slashed = await startTestApp({ config: testConfig({ CORS_ORIGINS: 'https://dash.example/' }) })
    try {
      const ok = await Client.connect(slashed.wsUrl, { ...withCookie(token), Origin: 'https://dash.example' })
      ok.send('subscribe', { sessionId: '11111111-1111-4111-8111-111111111111' })
      expect((await ok.next((m) => m.event === 'error')).data.message).toBe('session not found') // past the origin check
      ok.close()
    } finally {
      await slashed.close()
    }
  })

  it('accepts a client with no Origin (not a browser page, so no ambient cookie to abuse)', async () => {
    const token = await login('ws-cli')
    const sessionId = await newSession(token)
    const client = await Client.connect(a.wsUrl, withCookie(token))
    client.send('subscribe', { sessionId })
    await client.next((m) => m.event === 'subscribed')
    client.close()
  })
})

describe('subscriptions', () => {
  it('rejects subscribing to a session the user does not own, or a malformed id', async () => {
    const owner = await login('owner')
    const other = await login('other')
    const sessionId = await newSession(owner)
    const client = await Client.connect(a.wsUrl, withCookie(other))

    client.send('subscribe', { sessionId })
    expect((await client.next((m) => m.event === 'error')).data.message).toBe('session not found')
    client.send('subscribe', { sessionId: 'nope' })
    expect((await client.next((m) => m.event === 'error' && m.data.message !== 'session not found')).data.message).toMatch(/UUID/)
    client.close()
  })

  it('delivers session.updated when the session changes via REST', async () => {
    const token = await login('live')
    const sessionId = await newSession(token)
    const client = await Client.connect(a.wsUrl, withCookie(token))
    client.send('subscribe', { sessionId })
    await client.next((m) => m.event === 'subscribed')

    await request(a.url).post(`/api/sessions/${sessionId}/start`).set('Authorization', `Bearer ${token}`).expect(200)

    const event = WSEventSchema.parse(await client.next((m) => m.type === 'session.updated'))
    expect(event).toEqual({ type: 'session.updated', sessionId, status: 'CONNECTING_YOUTUBE', mode: 'DEMOCRACY' })
    client.close()
  })

  it('only delivers events for subscribed sessions', async () => {
    const token = await login('multi')
    const watched = await newSession(token)
    const ignored = await newSession(token)
    const client = await Client.connect(a.wsUrl, withCookie(token))
    client.send('subscribe', { sessionId: watched })
    await client.next((m) => m.event === 'subscribed')

    await request(a.url).post(`/api/sessions/${ignored}/start`).set('Authorization', `Bearer ${token}`).expect(200)
    await request(a.url).post(`/api/sessions/${watched}/start`).set('Authorization', `Bearer ${token}`).expect(200)

    await client.next((m) => m.type === 'session.updated')
    await new Promise((r) => setTimeout(r, 300)) // let the follow-up setup step arrive too
    const updates = client.messages.filter((m) => m.type === 'session.updated')
    expect(updates.length).toBeGreaterThan(0)
    expect(updates.every((m) => m.sessionId === watched)).toBe(true)
    client.close()
  })

  it('stops delivering after unsubscribe', async () => {
    const token = await login('unsub')
    const sessionId = await newSession(token)
    const client = await Client.connect(a.wsUrl, withCookie(token))
    client.send('subscribe', { sessionId })
    await client.next((m) => m.event === 'subscribed')
    client.send('unsubscribe', { sessionId })
    await client.next((m) => m.event === 'unsubscribed')

    await request(a.url).post(`/api/sessions/${sessionId}/start`).set('Authorization', `Bearer ${token}`).expect(200)
    await new Promise((r) => setTimeout(r, 300))
    expect(client.messages.some((m) => m.type === 'session.updated')).toBe(false)
    client.close()
  })

  it('fans a session’s events out to every subscribed connection', async () => {
    const token = await login('fan')
    const sessionId = await newSession(token)
    const one = await Client.connect(a.wsUrl, withCookie(token))
    const two = await Client.connect(a.wsUrl, withCookie(token))
    for (const c of [one, two]) {
      c.send('subscribe', { sessionId })
      await c.next((m) => m.event === 'subscribed')
    }
    await request(a.url).post(`/api/sessions/${sessionId}/start`).set('Authorization', `Bearer ${token}`).expect(200)
    await one.next((m) => m.type === 'session.updated')
    await two.next((m) => m.type === 'session.updated')
    one.close()
    two.close()
  })
})

describe('multi-worker broadcasting through Redis', () => {
  it('delivers an event produced on worker A to a client connected to worker B', async () => {
    const token = await login('workers')
    const sessionId = await newSession(token)
    const onB = await Client.connect(b.wsUrl, withCookie(token))
    onB.send('subscribe', { sessionId })
    await onB.next((m) => m.event === 'subscribed')

    // The state change happens through worker A only.
    await request(a.url).post(`/api/sessions/${sessionId}/start`).set('Authorization', `Bearer ${token}`).expect(200)

    expect(await onB.next((m) => m.type === 'session.updated')).toMatchObject({ sessionId, status: 'CONNECTING_YOUTUBE' })
    onB.close()
  })
})

describe('event bus', () => {
  it('drops events that violate the contract instead of publishing them', async () => {
    const bus = a.app.get(EventBus)
    const received: unknown[] = []
    const off = bus.subscribe((e) => received.push(e))
    await bus.publish({ type: 'session.updated', sessionId: 'not-a-uuid', status: 'DRAFT', mode: 'DEMOCRACY' })
    await new Promise((r) => setTimeout(r, 200))
    off()
    // (Other tests' sessions may still be emitting; only the invalid event matters here.)
    expect(received.filter((e) => (e as { sessionId?: string }).sessionId === 'not-a-uuid')).toEqual([])
  })
})
