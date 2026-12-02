import { Inject, Injectable } from '@nestjs/common'
import type { Config } from '@crowdchess/config'
import { APP_CONFIG, resolveJwtSecret } from '../config/config.js'
import { signToken, verifyToken } from './token.js'

export const SESSION_COOKIE = 'cc_session'
export const TOKEN_TTL_SECONDS = 8 * 60 * 60

/**
 * The session cookie's attributes, the same for setting and clearing it (a browser only clears a
 * cookie whose attributes match). In production it is `Secure`, so it never travels over plain HTTP.
 */
export function sessionCookieOptions(config: Pick<Config, 'NODE_ENV'>) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: config.NODE_ENV === 'production', path: '/' }
}

export interface RequestLike {
  headers: { authorization?: string; cookie?: string }
  cookies?: Record<string, string>
}

@Injectable()
export class AuthService {
  private readonly secret: string

  constructor(@Inject(APP_CONFIG) readonly config: Config) {
    this.secret = resolveJwtSecret(config)
  }

  /** The development sign-in: only when explicitly enabled, and never in production. */
  get devLoginAllowed(): boolean {
    return this.config.ALLOW_DEV_LOGIN && this.config.NODE_ENV !== 'production'
  }

  issueToken(userId: string): string {
    return signToken(userId, this.secret, TOKEN_TTL_SECONDS)
  }

  /** The user id a token proves, or null. */
  verify(token: string | undefined | null): string | null {
    if (!token) return null
    return verifyToken(token, this.secret)?.sub ?? null
  }

  /** Reads `Authorization: Bearer <token>`, falling back to the session cookie. */
  tokenFromRequest(req: RequestLike): string | undefined {
    const header = req.headers.authorization
    if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length).trim()
    return req.cookies?.[SESSION_COOKIE] ?? parseCookie(req.headers.cookie, SESSION_COOKIE)
  }
}

export function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return undefined
}
