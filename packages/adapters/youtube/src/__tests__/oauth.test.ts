import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  GOOGLE_SIGNIN_SCOPES,
  parseGoogleIdToken,
  RefreshingTokenProvider,
  YOUTUBE_READONLY_SCOPE,
  YoutubeAuthError,
  YoutubeOAuth,
  YoutubeServerError,
} from '../index.js'
import { MockYoutube } from '../testing/index.js'

let mock: MockYoutube
let oauth: YoutubeOAuth
beforeEach(async () => {
  mock = await MockYoutube.start()
  oauth = new YoutubeOAuth({
    clientId: mock.clientId,
    clientSecret: mock.clientSecret,
    redirectUri: 'http://localhost:3001/api/youtube/callback',
    tokenUrl: mock.tokenUrl,
  })
})
afterEach(async () => {
  await mock.close()
})

describe('authorizationUrl', () => {
  it('asks for offline, read-only access and carries the state', () => {
    const url = new URL(oauth.authorizationUrl('state-123'))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: mock.clientId,
      redirect_uri: 'http://localhost:3001/api/youtube/callback',
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/youtube.readonly',
      access_type: 'offline',
      prompt: 'consent',
      state: 'state-123',
    })
    expect(url.toString()).not.toContain(mock.clientSecret)
  })
})

describe('sign-in consent', () => {
  it('can ask for identity scopes and use another redirect, then returns the ID token', async () => {
    const url = new URL(oauth.authorizationUrl('s', { scopes: [...GOOGLE_SIGNIN_SCOPES, YOUTUBE_READONLY_SCOPE], redirectUri: 'http://localhost:3000/oauth/google' }))
    expect(url.searchParams.get('scope')).toBe('openid email profile https://www.googleapis.com/auth/youtube.readonly')
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3000/oauth/google')
    const tokens = await oauth.exchangeCode(mock.issueCode({ identity: { sub: '1234', email: 'ada@example.com', name: 'Ada' } }), { redirectUri: 'http://localhost:3000/oauth/google' })
    expect(mock.tokenRedirectUris.at(-1)).toBe('http://localhost:3000/oauth/google')
    expect(parseGoogleIdToken(tokens.idToken!, { clientId: mock.clientId })).toEqual({ sub: '1234', email: 'ada@example.com', name: 'Ada' })
    expect((await oauth.exchangeCode(mock.issueCode())).idToken).toBeUndefined() // a plain YouTube connection
  })
})

describe('parseGoogleIdToken', () => {
  const token = (claims: object) => `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`
  const valid = { iss: 'https://accounts.google.com', aud: 'my-client', sub: '42', email: 'a@b.example', name: ' Ada ', exp: 2_000 }
  const parse = (claims: object, now = 1_000_000) => () => parseGoogleIdToken(token(claims), { clientId: 'my-client', now: () => now })

  it('returns the account', () => {
    expect(parse(valid)()).toEqual({ sub: '42', email: 'a@b.example', name: 'Ada' })
    expect(parse({ ...valid, iss: 'accounts.google.com', aud: ['other', 'my-client'], email: undefined, name: '' })()).toEqual({ sub: '42', email: null, name: null })
  })

  it('rejects a token for another application', () => {
    expect(parse({ ...valid, aud: 'someone-else' })).toThrow(/another application/)
  })

  it('rejects a token not issued by Google', () => {
    expect(parse({ ...valid, iss: 'https://evil.example' })).toThrow(/not issued by Google/)
  })

  it('rejects an expired token', () => {
    expect(parse(valid, 2_000_000)).toThrow(/expired/)
    expect(parse({ ...valid, exp: undefined })).toThrow(/expired/)
  })

  it('rejects a token with no account or that is not a JWT', () => {
    expect(parse({ ...valid, sub: '' })).toThrow(/no account/)
    expect(() => parseGoogleIdToken('nope', { clientId: 'my-client' })).toThrow(YoutubeAuthError)
    expect(() => parseGoogleIdToken('a.!!!.c', { clientId: 'my-client' })).toThrow(/malformed/)
  })
})

describe('exchangeCode', () => {
  it('returns access and refresh tokens with an expiry', async () => {
    const before = Date.now()
    const tokens = await oauth.exchangeCode(mock.issueCode())
    expect(tokens.accessToken).toMatch(/^ya29\./)
    expect(tokens.refreshToken).toMatch(/^1\/\//)
    expect(tokens.scopes).toEqual(['https://www.googleapis.com/auth/youtube.readonly'])
    expect(tokens.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 3_600_000 - 1000)
  })

  it('rejects a code that is wrong or already used, without echoing it', async () => {
    const code = mock.issueCode()
    await oauth.exchangeCode(code)
    const err = await oauth.exchangeCode(code).catch((e) => e)
    expect(err).toBeInstanceOf(YoutubeAuthError)
    expect(err.reason).toBe('invalid_grant')
    expect(err.message).not.toContain(code)
    await expect(oauth.exchangeCode('nonsense')).rejects.toThrow(YoutubeAuthError)
  })

  it('rejects wrong client credentials', async () => {
    const bad = new YoutubeOAuth({ clientId: mock.clientId, clientSecret: 'wrong', redirectUri: 'http://x', tokenUrl: mock.tokenUrl })
    const err = await bad.exchangeCode(mock.issueCode()).catch((e) => e)
    expect(err).toBeInstanceOf(YoutubeAuthError)
    expect(err.message).not.toContain('wrong')
  })

  it('fails clearly when Google returns no refresh token', async () => {
    const noRefresh = new YoutubeOAuth({
      clientId: 'c',
      clientSecret: 's',
      redirectUri: 'http://x',
      fetch: async () => new Response(JSON.stringify({ access_token: 'a', expires_in: 3600 }), { status: 200 }),
    })
    await expect(noRefresh.exchangeCode('x')).rejects.toThrow(/refresh token/)
  })

  it('reports a Google outage as a server error', async () => {
    const down = new YoutubeOAuth({ clientId: 'c', clientSecret: 's', redirectUri: 'http://x', fetch: async () => new Response('', { status: 503 }) })
    await expect(down.refresh('r')).rejects.toThrow(YoutubeServerError)
  })
})

describe('refresh', () => {
  it('trades a refresh token for a new access token', async () => {
    const { refreshToken } = await oauth.exchangeCode(mock.issueCode())
    const refreshed = await oauth.refresh(refreshToken)
    expect(refreshed.accessToken).toMatch(/^ya29\./)
    expect(refreshed.expiresAt.getTime()).toBeGreaterThan(Date.now())
  })

  it('reports a revoked refresh token as an auth error', async () => {
    const { refreshToken } = await oauth.exchangeCode(mock.issueCode())
    mock.revokeRefreshTokens()
    const err = await oauth.refresh(refreshToken).catch((e) => e)
    expect(err).toBeInstanceOf(YoutubeAuthError)
    expect(err.reason).toBe('invalid_grant')
  })
})

describe('RefreshingTokenProvider', () => {
  it('reuses the token until shortly before it expires, then refreshes', async () => {
    const { refreshToken } = await oauth.exchangeCode(mock.issueCode())
    let now = Date.now()
    const provider = new RefreshingTokenProvider(oauth, refreshToken, { now: () => now })
    const issuedBefore = mock.issuedAccessTokens

    const first = await provider.getAccessToken()
    expect(await provider.getAccessToken()).toBe(first)
    expect(mock.issuedAccessTokens).toBe(issuedBefore + 1)

    now += 3_600_000 - 30_000 // inside the 60 s safety margin
    const second = await provider.getAccessToken()
    expect(second).not.toBe(first)
    expect(mock.issuedAccessTokens).toBe(issuedBefore + 2)
  })

  it('shares one refresh between concurrent callers', async () => {
    const { refreshToken } = await oauth.exchangeCode(mock.issueCode())
    const provider = new RefreshingTokenProvider(oauth, refreshToken)
    const issuedBefore = mock.issuedAccessTokens
    const tokens = await Promise.all(Array.from({ length: 10 }, () => provider.getAccessToken()))
    expect(new Set(tokens).size).toBe(1)
    expect(mock.issuedAccessTokens).toBe(issuedBefore + 1)
  })

  it('uses a supplied initial token without refreshing, and invalidate forces a refresh', async () => {
    const { refreshToken, accessToken, expiresAt } = await oauth.exchangeCode(mock.issueCode())
    const issued = mock.issuedAccessTokens
    const provider = new RefreshingTokenProvider(oauth, refreshToken, { initial: { accessToken, expiresAt } })
    expect(await provider.getAccessToken()).toBe(accessToken)
    expect(mock.issuedAccessTokens).toBe(issued)
    provider.invalidate()
    expect(await provider.getAccessToken()).not.toBe(accessToken)
  })

  it('propagates a refresh failure and recovers on the next call', async () => {
    const { refreshToken } = await oauth.exchangeCode(mock.issueCode())
    const provider = new RefreshingTokenProvider(oauth, refreshToken)
    mock.revokeRefreshTokens()
    await expect(provider.getAccessToken()).rejects.toThrow(YoutubeAuthError)
    const spy = vi.spyOn(oauth, 'refresh').mockResolvedValue({ accessToken: 'fresh', expiresAt: new Date(Date.now() + 3_600_000) })
    expect(await provider.getAccessToken()).toBe('fresh')
    spy.mockRestore()
  })
})
