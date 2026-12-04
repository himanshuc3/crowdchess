import { type CanActivate, type ExecutionContext, HttpException, HttpStatus, Inject, Injectable, Logger, Optional, SetMetadata } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request, Response } from 'express'
import { AuthService } from '../auth/auth.service.js'
import { RedisService } from '../redis/redis.service.js'
import { AuditService } from './audit.service.js'
import { RedisRateLimiter } from './redis-rate-limiter.js'

export interface RateLimitPolicy {
  limit: number
  windowMs: number
}

/** Named policies. Routes pick one with `@RateLimit('name')`; everything else uses `default`. */
export const DEFAULT_POLICIES = {
  default: { limit: 300, windowMs: 60_000 },
  /** Sign-in and OAuth start: few legitimate attempts, worth guessing at. */
  auth: { limit: 20, windowMs: 60_000 },
  /** Start / pause / resume / stop, create session. */
  control: { limit: 60, windowMs: 60_000 },
} satisfies Record<string, RateLimitPolicy>

export type PolicyName = keyof typeof DEFAULT_POLICIES
export const RATE_LIMIT_POLICIES = Symbol('RATE_LIMIT_POLICIES')
export const RATE_LIMIT_PREFIX = Symbol('RATE_LIMIT_PREFIX')

const KEY = 'rate-limit-policy'
export const RateLimit = (name: PolicyName) => SetMetadata(KEY, name)
/**
 * For an internal, cheap endpoint that the reverse proxy calls on every request (the gate check):
 * counting those would use up visitors' allowance for nothing.
 */
export const NoRateLimit = () => SetMetadata(KEY, 'none')

/**
 * Applies a per-caller limit to every route. The caller is the signed-in user when the request
 * proves one, otherwise the client address. Over the limit: 429 with `Retry-After`.
 * If Redis is unreachable the request is let through (and logged): losing the limiter must not
 * take the whole dashboard down.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger('RateLimit')
  private readonly limiter: RedisRateLimiter
  private readonly policies: Record<PolicyName, RateLimitPolicy>

  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    redis: RedisService,
    @Optional() @Inject(RATE_LIMIT_POLICIES) overrides?: Partial<Record<PolicyName, RateLimitPolicy>>,
    @Optional() @Inject(RATE_LIMIT_PREFIX) prefix?: string,
  ) {
    this.limiter = new RedisRateLimiter(redis.client, prefix ? `${prefix}http:` : 'crowdchess:rl:http:')
    this.policies = { ...DEFAULT_POLICIES, ...overrides }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true
    const http = context.switchToHttp()
    const req = http.getRequest<Request>()
    const chosen = this.reflector.getAllAndOverride<PolicyName | 'none' | undefined>(KEY, [context.getHandler(), context.getClass()])
    if (chosen === 'none') return true
    const name: PolicyName = chosen ?? 'default'
    const policy = this.policies[name]
    const userId = this.auth.verify(this.auth.tokenFromRequest(req))
    const caller = userId ? `user:${userId}` : `ip:${req.ip ?? 'unknown'}`

    let result
    try {
      result = await this.limiter.hit(`${name}:${caller}`, policy.limit, policy.windowMs)
    } catch (err) {
      this.logger.error(`Rate limiter unavailable, letting the request through: ${(err as Error).message}`)
      return true
    }
    if (result.allowed) return true

    const retryAfter = Math.ceil(result.retryAfterMs / 1000)
    http.getResponse<Response>().setHeader('Retry-After', String(retryAfter))
    this.audit.record('rate_limit.exceeded', { policy: name, caller, path: req.path })
    throw new HttpException({ statusCode: 429, error: 'Too Many Requests', message: `Too many requests; try again in ${retryAfter}s` }, HttpStatus.TOO_MANY_REQUESTS)
  }
}
