import { Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common'
import { YouTubeCallbackQuerySchema, type YouTubeCallbackQuery } from '@crowdchess/contracts'
import { AuthGuard } from '../auth/auth.guard.js'
import { CurrentUserId } from '../auth/current-user.decorator.js'
import { ZodValidationPipe } from '../common/zod-validation.pipe.js'
import { RateLimit } from '../security/rate-limit.js'
import { YoutubeService } from './youtube.service.js'

@Controller('api/youtube')
@UseGuards(AuthGuard)
export class YoutubeController {
  constructor(private readonly youtube: YoutubeService) {}

  @Get('status')
  status(@CurrentUserId() userId: string) {
    return this.youtube.status(userId)
  }

  @Post('connect')
  @RateLimit('auth')
  @HttpCode(200)
  connect(@CurrentUserId() userId: string) {
    return this.youtube.connect(userId)
  }

  @Get('callback')
  @RateLimit('auth')
  callback(
    @CurrentUserId() userId: string,
    @Query(new ZodValidationPipe(YouTubeCallbackQuerySchema)) query: YouTubeCallbackQuery,
  ) {
    return this.youtube.completeCallback(userId, query.code, query.state)
  }

  @Get('broadcasts')
  broadcasts(@CurrentUserId() userId: string) {
    return this.youtube.listBroadcasts(userId)
  }
}
