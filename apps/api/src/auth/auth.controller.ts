import { Body, Controller, Get, HttpCode, NotFoundException, Post, Res, UseGuards } from '@nestjs/common'
import { z } from 'zod'
import type { Response } from 'express'
import { PrismaService } from '../prisma/prisma.service.js'
import { ZodValidationPipe } from '../common/zod-validation.pipe.js'
import { AuthGuard } from './auth.guard.js'
import { AuthService, SESSION_COOKIE, TOKEN_TTL_SECONDS } from './auth.service.js'
import { CurrentUserId } from './current-user.decorator.js'
import { AuditService } from '../security/audit.service.js'
import { RateLimit } from '../security/rate-limit.js'

const DevLoginSchema = z.object({ displayName: z.string().trim().min(1).max(64) })

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Development-only sign-in that creates a streamer user and returns a session token.
   * Real sign-in arrives with the streamer setup flow; this route does not exist in production.
   */
  @Post('dev-login')
  @RateLimit('auth')
  @HttpCode(200)
  async devLogin(
    @Body(new ZodValidationPipe(DevLoginSchema)) body: z.infer<typeof DevLoginSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (this.auth.config.NODE_ENV === 'production') throw new NotFoundException()
    const user = await this.prisma.user.create({ data: { displayName: body.displayName } })
    const token = this.auth.issueToken(user.id)
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: false, // this route does not exist in production
      maxAge: TOKEN_TTL_SECONDS * 1000,
      path: '/',
    })
    this.audit.record('auth.login', { userId: user.id, method: 'dev-login' })
    return { token, user: { id: user.id, displayName: user.displayName } }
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
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/' })
    this.audit.record('auth.logout', {})
    return { ok: true as const }
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUserId() userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new NotFoundException()
    return { user: { id: user.id, displayName: user.displayName } }
  }
}
