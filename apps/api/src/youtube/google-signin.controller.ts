import { timingSafeEqual } from 'node:crypto'
import { BadRequestException, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { GoogleSignInCallbackQuerySchema, type GoogleSignInCallbackQuery, type GoogleSignInResponse, type MeResponse } from '@crowdchess/contracts'
import { AuthService, SESSION_COOKIE, TOKEN_TTL_SECONDS, parseCookie, sessionCookieOptions } from '../auth/auth.service.js'
import { ZodValidationPipe } from '../common/zod-validation.pipe.js'
import { AuditService } from '../security/audit.service.js'
import { RateLimit } from '../security/rate-limit.js'
import { YoutubeService } from './youtube.service.js'

/** Holds the sign-in state in the browser that started sign-in, so nobody else's link can finish it. */
export const SIGNIN_STATE_COOKIE = 'cc_signin'
const SIGNIN_STATE_TTL_MS = 10 * 60 * 1000

/**
 * Streamer sign-in with Google. One consent covers the account and read-only YouTube access, so a
 * streamer who signs in has their channel connected as well.
 *
 * The callback is not signed in, so it is protected against login CSRF (someone sending a victim
 * a link that signs them into the attacker's account): the one-time state must match the cookie
 * set in the browser that started sign-in.
 */
@Controller('api/auth/google')
export class GoogleSignInController {
  constructor(
    private readonly youtube: YoutubeService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  @Post()
  @RateLimit('auth')
  @HttpCode(200)
  async start(@Res({ passthrough: true }) res: Response): Promise<GoogleSignInResponse> {
    const { redirectUrl, state } = await this.youtube.startSignIn()
    res.cookie(SIGNIN_STATE_COOKIE, state, { ...sessionCookieOptions(this.auth.config), maxAge: SIGNIN_STATE_TTL_MS })
    return { redirectUrl }
  }

  @Get('callback')
  @RateLimit('auth')
  async callback(
    @Query(new ZodValidationPipe(GoogleSignInCallbackQuerySchema)) query: GoogleSignInCallbackQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeResponse> {
    const expected = req.cookies?.[SIGNIN_STATE_COOKIE] ?? parseCookie(req.headers.cookie, SIGNIN_STATE_COOKIE)
    res.clearCookie(SIGNIN_STATE_COOKIE, sessionCookieOptions(this.auth.config))
    if (!expected || !sameString(expected, query.state)) {
      this.audit.record('oauth.state_invalid', { flow: 'signin', reason: expected ? 'started in another browser' : 'no sign-in in progress' })
      throw new BadRequestException('This sign-in was not started in this browser; please sign in again')
    }
    const user = await this.youtube.completeSignIn(query.code, query.state)
    res.cookie(SESSION_COOKIE, this.auth.issueToken(user.id), { ...sessionCookieOptions(this.auth.config), maxAge: TOKEN_TTL_SECONDS * 1000 })
    this.audit.record('auth.login', { userId: user.id, method: 'google' })
    return { user }
  }
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
