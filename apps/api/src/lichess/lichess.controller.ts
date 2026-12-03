import { Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common'
import { LichessVerifyCallbackQuerySchema, type LichessVerifyCallbackQuery, type LichessVerifyResponse, type MeResponse } from '@crowdchess/contracts'
import { AuthGuard } from '../auth/auth.guard.js'
import { CurrentUserId } from '../auth/current-user.decorator.js'
import { ZodValidationPipe } from '../common/zod-validation.pipe.js'
import { OrchestratorService } from '../orchestrator/orchestrator.service.js'
import { RateLimit } from '../security/rate-limit.js'
import { LichessVerificationService } from './lichess-verification.service.js'

@Controller('api/lichess')
@UseGuards(AuthGuard)
export class LichessController {
  constructor(
    private readonly orchestrator: OrchestratorService,
    private readonly verification: LichessVerificationService,
  ) {}

  /** The bot's Lichess username: who the streamer challenges to start the game. */
  @Get('bot')
  async bot() {
    return { username: await this.orchestrator.botUsername() }
  }

  /** Starts proving which Lichess account is the streamer's; returns Lichess's consent address. */
  @Post('verify')
  @RateLimit('auth')
  @HttpCode(200)
  verify(@CurrentUserId() userId: string): Promise<LichessVerifyResponse> {
    return this.verification.start(userId)
  }

  /** Finishes it with the `code` and `state` Lichess put in the redirect. */
  @Get('verify/callback')
  @RateLimit('auth')
  async callback(
    @CurrentUserId() userId: string,
    @Query(new ZodValidationPipe(LichessVerifyCallbackQuerySchema)) query: LichessVerifyCallbackQuery,
  ): Promise<MeResponse> {
    return { user: await this.verification.complete(userId, query.code, query.state) }
  }
}
