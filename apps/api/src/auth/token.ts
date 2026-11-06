import { createHmac, timingSafeEqual } from 'node:crypto'

export interface TokenPayload {
  /** User id. */
  sub: string
  iat: number
  exp: number
}

const HEADER = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))

/** Signs an HS256 JWT. */
export function signToken(userId: string, secret: string, ttlSeconds: number, nowMs = Date.now()): string {
  const iat = Math.floor(nowMs / 1000)
  const payload = base64url(JSON.stringify({ sub: userId, iat, exp: iat + ttlSeconds } satisfies TokenPayload))
  return `${HEADER}.${payload}.${sign(`${HEADER}.${payload}`, secret)}`
}

/**
 * Verifies signature and expiry. Returns the payload, or null for anything wrong with the token
 * (callers should not tell the client why).
 */
export function verifyToken(token: string, secret: string, nowMs = Date.now()): TokenPayload | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [header, payload, signature] = parts
  if (header !== HEADER) return null // pins the algorithm; rejects `alg: none` and friends

  const expected = Buffer.from(sign(`${header}.${payload}`, secret))
  const actual = Buffer.from(signature)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<TokenPayload>
    if (typeof claims.sub !== 'string' || typeof claims.exp !== 'number' || typeof claims.iat !== 'number') return null
    if (claims.exp <= Math.floor(nowMs / 1000)) return null
    return claims as TokenPayload
  } catch {
    return null
  }
}

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url')
}

function base64url(text: string): string {
  return Buffer.from(text).toString('base64url')
}
