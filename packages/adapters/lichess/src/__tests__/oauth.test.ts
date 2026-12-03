import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPkce, LichessAuthError, LichessOAuth, pkceChallenge } from '../index.js'
import { MockLichess } from '../testing/index.js'

const REDIRECT = 'http://localhost:3000/oauth/lichess'
let mock: MockLichess
let oauth: LichessOAuth

beforeEach(async () => {
  mock = await MockLichess.start()
  oauth = new LichessOAuth({ clientId: 'crowdchess', redirectUri: REDIRECT, baseUrl: mock.url })
})

afterEach(async () => {
  await mock.close()
})

describe('PKCE', () => {
  it('derives the challenge as BASE64URL(SHA256(verifier))', () => {
    const { verifier, challenge } = createPkce()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'))
    // The example from RFC 7636, appendix B.
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
    expect(createPkce().verifier).not.toBe(verifier)
  })
})

describe('LichessOAuth', () => {
  it('builds the consent URL Lichess expects, with the username hint', () => {
    const url = new URL(oauth.authorizationUrl({ state: 'st', challenge: 'ch', username: 'Magnus' }))
    expect(url.origin + url.pathname).toBe(`${mock.url}/oauth`)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'crowdchess',
      redirect_uri: REDIRECT,
      code_challenge_method: 'S256',
      code_challenge: 'ch',
      state: 'st',
      username: 'Magnus',
    })
    expect(new URL(oauth.authorizationUrl({ state: 'st', challenge: 'ch' })).searchParams.has('username')).toBe(false)
    expect(new URL(new LichessOAuth({ clientId: 'x', redirectUri: REDIRECT }).authorizationUrl({ state: 's', challenge: 'c' })).origin).toBe('https://lichess.org')
  })

  it('learns the account from the code, then revokes the token', async () => {
    const pkce = createPkce()
    const code = mock.issueOAuthCode({ username: 'DrNykterstein', challenge: pkce.challenge, redirectUri: REDIRECT })
    expect(await oauth.verifyAccount(code, pkce.verifier)).toEqual({ id: 'drnykterstein', username: 'DrNykterstein' })
    expect(mock.revokedTokens).toHaveLength(1)
    expect(mock.activeUserTokens).toBe(0)
  })

  it('refuses a wrong verifier, a reused code, or a code for another redirect', async () => {
    const pkce = createPkce()
    const code = mock.issueOAuthCode({ username: 'a', challenge: pkce.challenge, redirectUri: REDIRECT })
    await expect(oauth.verifyAccount(code, createPkce().verifier)).rejects.toThrow(LichessAuthError)
    const again = mock.issueOAuthCode({ username: 'a', challenge: pkce.challenge, redirectUri: REDIRECT })
    await oauth.verifyAccount(again, pkce.verifier)
    await expect(oauth.verifyAccount(again, pkce.verifier)).rejects.toThrow(/invalid_grant/)
    const elsewhere = mock.issueOAuthCode({ username: 'a', challenge: pkce.challenge, redirectUri: 'https://evil.example/cb' })
    const err = await oauth.verifyAccount(elsewhere, pkce.verifier).catch((e: Error) => e)
    expect(err).toBeInstanceOf(LichessAuthError)
    expect(String(err)).not.toContain(elsewhere) // the code never appears in errors
  })
})
