import { Body, Controller, Get, HttpCode, NotFoundException, Post, Res, UseGuards } from '@nestjs/common'
import { z } from 'zod'
import type { Response } from 'express'
import { LichessUsernameSchema, type AuthUser } from '@crowdchess/contracts'
import { PrismaService } from '../prisma/prisma.service.js'
import { ZodValidationPipe } from '../common/zod-validation.pipe.js'
import { AuthGuard } from './auth.guard.js'
import { AuthService, SESSION_COOKIE, TOKEN_TTL_SECONDS, sessionCookieOptions } from './auth.service.js'
import { CurrentUserId } from './current-user.decorator.js'
import { AuditService } from '../security/audit.service.js'
import { RateLimit } from '../security/rate-limit.js'

const DevLoginSchema = z.object({
  displayName: z.string().trim().min(1).max(64),
  /** Counted as verified, so tests and local development can skip Lichess OAuth. */
  lichessUsername: LichessUsernameSchema.optional(),
})

/** What the browser learns about the signed-in streamer. */
export function toAuthUser(user: { id: string; displayName: string; lichessUsername: string | null }): AuthUser {
  return { id: user.id, displayName: user.displayName, lichessUsername: user.lichessUsername }
}

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Sign-in without Google, for local development and automated tests: creates a streamer user
   * (optionally with a Lichess account taken as verified) and returns a session token. It exists
   * only when ALLOW_DEV_LOGIN=true, and never in production: anyone could use it.
   */
  @Post('dev-login')
  @RateLimit('auth')
  @HttpCode(200)
  async devLogin(
    @Body(new ZodValidationPipe(DevLoginSchema)) body: z.infer<typeof DevLoginSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!this.auth.devLoginAllowed) throw new NotFoundException()
    const lichess = body.lichessUsername
      ? { lichessUsername: body.lichessUsername, lichessUserId: body.lichessUsername.toLowerCase(), lichessVerifiedAt: new Date() }
      : {}
    const user = await this.prisma.user.create({ data: { displayName: body.displayName, ...lichess } })
    const token = this.auth.issueToken(user.id)
    res.cookie(SESSION_COOKIE, token, { ...sessionCookieOptions(this.auth.config), maxAge: TOKEN_TTL_SECONDS * 1000 })
    this.audit.record('auth.login', { userId: user.id, method: 'dev-login' })
    return { token, user: toAuthUser(user) }
  }

  /**
   * Ends the browser session by clearing its cookie. Open to anyone, signed in or not: signing out
   * must work even when the token has already expired. A bearer token is not revoked (tokens are
   * stateless and expire on their own); this is about the browser.
   */
  @Post('logout')
  @RateLimit('auth')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions(this.auth.config))
    this.audit.record('auth.logout', {})
    return { ok: true as const }
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUserId() userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new NotFoundException()
    return { user: toAuthUser(user) }
  }
}
