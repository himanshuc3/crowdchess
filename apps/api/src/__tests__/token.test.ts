import { describe, it, expect } from 'vitest'
import { signToken, verifyToken } from '../auth/token.js'

const SECRET = 'a-secret-that-is-long-enough-for-hs256'
const NOW = Date.UTC(2026, 10, 7, 12, 0, 0)

describe('signToken / verifyToken', () => {
  it('round-trips the user id', () => {
    const token = signToken('user-1', SECRET, 60, NOW)
    expect(verifyToken(token, SECRET, NOW + 1000)?.sub).toBe('user-1')
  })

  it('rejects an expired token', () => {
    const token = signToken('user-1', SECRET, 60, NOW)
    expect(verifyToken(token, SECRET, NOW + 61_000)).toBeNull()
    expect(verifyToken(token, SECRET, NOW + 60_000)).toBeNull() // exp is exclusive
  })

  it('rejects a different secret', () => {
    expect(verifyToken(signToken('user-1', SECRET, 60, NOW), 'another-secret-another-secret-12345', NOW)).toBeNull()
  })

  it('rejects a tampered payload', () => {
    const [h, , s] = signToken('user-1', SECRET, 60, NOW).split('.')
    const forged = Buffer.from(JSON.stringify({ sub: 'admin', iat: 1, exp: 9_999_999_999 })).toString('base64url')
    expect(verifyToken(`${h}.${forged}.${s}`, SECRET, NOW)).toBeNull()
  })

  it('rejects alg:none and other headers', () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
    const payload = Buffer.from(JSON.stringify({ sub: 'u', iat: 1, exp: 9_999_999_999 })).toString('base64url')
    expect(verifyToken(`${header}.${payload}.`, SECRET, NOW)).toBeNull()
    expect(verifyToken(`${header}.${payload}.x`, SECRET, NOW)).toBeNull()
  })

  it.each(['', 'abc', 'a.b', 'a.b.c.d', '...'])('rejects garbage %j', (garbage) => {
    expect(verifyToken(garbage, SECRET, NOW)).toBeNull()
  })
})
