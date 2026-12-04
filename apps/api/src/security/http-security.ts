import type { NextFunction, Request, Response } from 'express'
import { parseCookie, SESSION_COOKIE } from '../auth/auth.service.js'
import type { AuditService } from './audit.service.js'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Headers for a JSON API: nothing it returns is ever meant to be framed, sniffed or run as a page. */
export function securityHeaders(production: boolean) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site')
    res.setHeader('Cache-Control', 'no-store')
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    next()
  }
}

/**
 * CSRF defence for requests that authenticate with the session cookie, which browsers attach on
 * their own to requests that another site triggers. A state-changing request carried by the cookie
 * must come from one of our own origins (browsers always send `Origin` on cross-site POSTs).
 * Requests that carry an explicit `Authorization` header cannot be forged this way and pass.
 * (The cookie is also SameSite=Lax; this check is the second layer.)
 */
export function csrfProtection(allowedOrigins: string[], audit: AuditService) {
  const allowed = new Set(allowedOrigins.map((o) => o.replace(/\/$/, '')))
  return (req: Request, res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method) || req.headers.authorization) return next()
    if (!parseCookie(req.headers.cookie, SESSION_COOKIE)) return next() // nothing ambient to abuse
    // The password gate's form. It does nothing with the session: it only hands out the gate cookie,
    // and only for the right password, so a forged post gains nothing. It has to be let through
    // because a plain form post from a page with `Referrer-Policy: no-referrer` carries `Origin: null`.
    if (req.method === 'POST' && req.path === '/gate') return next()
    const origin = req.headers.origin ?? originOf(req.headers.referer)
    if (origin && allowed.has(origin)) return next()
    audit.record('csrf.blocked', { method: req.method, path: req.path, origin: origin ?? 'none' })
    res.status(403).json({ statusCode: 403, error: 'Forbidden', message: 'Cross-site request refused' })
  }
}

function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}
