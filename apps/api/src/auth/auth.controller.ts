import { Body, Controller, Get, HttpCode, NotFoundException, Post, Res, UseGuards } from '@nestjs/common'
import { z } from 'zod'
import type { Response } from 'express'
import { PrismaService } from '../prisma/prisma.service.js'
import { ZodValidationPipe } from '../common/zod-validation.pipe.js'
import { AuthGuard } from './auth.guard.js'
import { AuthService, SESSION_COOKIE, TOKEN_TTL_SECONDS } from './auth.service.js'
import { CurrentUserId } from './current-user.decorator.js'

const DevLoginSchema = z.object({ displayName: z.string().trim().min(1).max(64) })

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Development-only sign-in that creates a streamer user and returns a session token.
   * Real sign-in arrives with the streamer setup flow; this route does not exist in production.
   */
  @Post('dev-login')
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
      secure: false,
      maxAge: TOKEN_TTL_SECONDS * 1000,
      path: '/',
    })
    return { token, user: { id: user.id, displayName: user.displayName } }
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUserId() userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new NotFoundException()
    return { user: { id: user.id, displayName: user.displayName } }
  }
}
