import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common'
import { CreateSessionRequestSchema, type CreateSessionRequest } from '@crowdchess/contracts'
import { AuthGuard } from '../auth/auth.guard.js'
import { CurrentUserId } from '../auth/current-user.decorator.js'
import { ZodValidationPipe } from '../common/zod-validation.pipe.js'
import { RateLimit } from '../security/rate-limit.js'
import { SessionsService } from './sessions.service.js'

@Controller('api/sessions')
@UseGuards(AuthGuard)
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Post()
  @RateLimit('control')
  create(
    @CurrentUserId() userId: string,
    @Body(new ZodValidationPipe(CreateSessionRequestSchema)) body: CreateSessionRequest,
  ) {
    return this.sessions.create(userId, body)
  }

  @Get()
  list(@CurrentUserId() userId: string) {
    return this.sessions.list(userId)
  }

  @Get(':id')
  get(@CurrentUserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.get(userId, id)
  }

  @Post(':id/start')
  @RateLimit('control')
  @HttpCode(200)
  start(@CurrentUserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.control(userId, id, { type: 'START' }, 'streamer pressed Start')
  }

  @Post(':id/pause')
  @RateLimit('control')
  @HttpCode(200)
  pause(@CurrentUserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.control(userId, id, { type: 'PAUSE' }, 'streamer pressed Pause')
  }

  @Post(':id/resume')
  @RateLimit('control')
  @HttpCode(200)
  resume(@CurrentUserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.resume(userId, id)
  }

  @Post(':id/stop')
  @RateLimit('control')
  @HttpCode(200)
  stop(@CurrentUserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.control(userId, id, { type: 'ABORT' }, 'streamer pressed Stop')
  }

  @Delete(':id')
  @RateLimit('control')
  @HttpCode(204)
  async remove(@CurrentUserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.sessions.delete(userId, id)
  }
}
