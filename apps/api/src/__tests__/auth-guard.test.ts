import { describe, it, expect } from 'vitest'
import { UnauthorizedException, type ExecutionContext } from '@nestjs/common'
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js'
import { AuthService, SESSION_COOKIE } from '../auth/auth.service.js'
import { AuditService } from '../security/audit.service.js'
import { signToken } from '../auth/token.js'
import { testConfig, TEST_JWT_SECRET } from './test-app.js'

const auth = new AuthService(testConfig())
const guard = new AuthGuard(auth, new AuditService())

function contextFor(req: Partial<AuthenticatedRequest>): { ctx: ExecutionContext; req: AuthenticatedRequest } {
  const request = { headers: {}, ...req } as AuthenticatedRequest
  const ctx = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext
  return { ctx, req: request }
}

describe('AuthGuard', () => {
  it('rejects a request with no credentials', () => {
    expect(() => guard.canActivate(contextFor({}).ctx)).toThrow(UnauthorizedException)
  })

  it('accepts a Bearer token and sets req.user', () => {
    const { ctx, req } = contextFor({ headers: { authorization: `Bearer ${auth.issueToken('user-1')}` } })
    expect(guard.canActivate(ctx)).toBe(true)
    expect(req.user).toEqual({ id: 'user-1' })
  })

  it('accepts the session cookie (parsed or raw)', () => {
    const token = auth.issueToken('user-2')
    expect(guard.canActivate(contextFor({ headers: {}, cookies: { [SESSION_COOKIE]: token } }).ctx)).toBe(true)
    const raw = contextFor({ headers: { cookie: `other=1; ${SESSION_COOKIE}=${token}` } })
    expect(guard.canActivate(raw.ctx)).toBe(true)
    expect(raw.req.user.id).toBe('user-2')
  })

  it('prefers the Authorization header over the cookie', () => {
    const { ctx, req } = contextFor({
      headers: { authorization: `Bearer ${auth.issueToken('header-user')}` },
      cookies: { [SESSION_COOKIE]: auth.issueToken('cookie-user') },
    })
    guard.canActivate(ctx)
    expect(req.user.id).toBe('header-user')
  })

  it('rejects an expired token', () => {
    const expired = signToken('user-1', TEST_JWT_SECRET, 60, Date.now() - 3_600_000)
    expect(() => guard.canActivate(contextFor({ headers: { authorization: `Bearer ${expired}` } }).ctx)).toThrow(UnauthorizedException)
  })

  it('rejects a token signed with another secret', () => {
    const forged = signToken('user-1', 'some-other-secret-some-other-secret-1', 60)
    expect(() => guard.canActivate(contextFor({ headers: { authorization: `Bearer ${forged}` } }).ctx)).toThrow(UnauthorizedException)
  })

  it('does not accept a non-Bearer Authorization scheme', () => {
    const token = auth.issueToken('user-1')
    expect(() => guard.canActivate(contextFor({ headers: { authorization: `Basic ${token}` } }).ctx)).toThrow(UnauthorizedException)
  })
})

describe('AuthService secret', () => {
  it('refuses a short JWT_SECRET', () => {
    expect(() => new AuthService(testConfig({ JWT_SECRET: 'short' }))).toThrow(/at least 32/)
  })

  it('requires JWT_SECRET in production', () => {
    expect(() => new AuthService(testConfig({ NODE_ENV: 'production', JWT_SECRET: undefined }))).toThrow(/required in production/)
  })

  it('falls back to a random secret outside production', () => {
    const a = new AuthService(testConfig({ JWT_SECRET: undefined }))
    const b = new AuthService(testConfig({ JWT_SECRET: undefined }))
    expect(a.verify(a.issueToken('u'))).toBe('u')
    expect(b.verify(a.issueToken('u'))).toBeNull()
  })
})
