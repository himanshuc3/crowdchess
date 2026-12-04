import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import type { Config } from '@crowdchess/config'
import { APP_CONFIG, resolveJwtSecret } from '../config/config.js'

export const GATE_COOKIE = 'cc_gate'
export const GATE_TTL_SECONDS = 30 * 24 * 60 * 60

/**
 * The shared password in front of the whole site (for the judges). Enabled when GATE_PASSWORD is set.
 *
 * A visitor enters GATE_USER and GATE_PASSWORD once and gets a signed cookie, `exp.signature`,
 * where the signature is an HMAC over the expiry and a fingerprint of the credentials. Changing
 * the password (or the user) therefore invalidates every cookie handed out before. The key is
 * derived from JWT_SECRET, so no extra secret is needed.
 */
@Injectable()
export class GateService {
  private readonly key: Buffer | null
  private readonly fingerprint: string

  constructor(@Inject(APP_CONFIG) private readonly config: Config) {
    const { GATE_USER: user, GATE_PASSWORD: password } = config
    this.key = password ? createHmac('sha256', resolveJwtSecret(config)).update('crowdchess gate v1').digest() : null
    this.fingerprint = password ? createHash('sha256').update(`${user}\n${password}`).digest('base64url') : ''
  }

  /** The cookie is Secure in production (HTTPS only). */
  get secureCookie(): boolean {
    return this.config.NODE_ENV === 'production'
  }

  get enabled(): boolean {
    return this.key !== null
  }

  /** True when both match. Compares fixed-length digests, so timing says nothing about the values. */
  checkCredentials(user: string, password: string): boolean {
    if (!this.enabled) return false
    const digest = (s: string) => createHash('sha256').update(s).digest()
    const userOk = timingSafeEqual(digest(user), digest(this.config.GATE_USER ?? ''))
    const passwordOk = timingSafeEqual(digest(password), digest(this.config.GATE_PASSWORD ?? ''))
    return userOk && passwordOk
  }

  /** A cookie value good for GATE_TTL_SECONDS. */
  issue(now = Date.now()): string {
    const exp = Math.floor(now / 1000) + GATE_TTL_SECONDS
    return `${exp}.${this.sign(exp)}`
  }

  /** Whether a cookie value is one we issued, for the current credentials, and not expired. */
  verify(value: string | undefined | null, now = Date.now()): boolean {
    if (!this.enabled || !value) return false
    const [expText, signature, extra] = value.split('.')
    if (extra !== undefined || !expText || !signature || !/^\d{1,12}$/.test(expText)) return false
    const exp = Number(expText)
    if (exp * 1000 <= now) return false
    const expected = Buffer.from(this.sign(exp))
    const given = Buffer.from(signature)
    return expected.length === given.length && timingSafeEqual(expected, given)
  }

  private sign(exp: number): string {
    return createHmac('sha256', this.key!).update(`${exp}.${this.fingerprint}`).digest('base64url')
  }
}

/**
 * Where to go after the gate: only a path on this site. Anything else (another site, `//host`,
 * a backslash trick, the gate itself) goes to the home page.
 */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || next.length > 2000) return '/'
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\r\n]/.test(next)) return '/'
  if (next === '/gate' || next.startsWith('/gate?') || next.startsWith('/gate/')) return '/'
  return next
}
