import { type ArgumentsHost, Catch, type ExceptionFilter, HttpStatus } from '@nestjs/common'
import {
  ConcurrentTransitionError,
  GameNotFoundError,
  InvalidRoundStateError,
  InvalidTransitionError,
  RoundConflictError,
  RoundNotFoundError,
  SessionNotFoundError,
} from '@crowdchess/game-core'
import type { Response } from 'express'

/** Turns domain errors from game-core into HTTP responses instead of 500s. */
@Catch(
  SessionNotFoundError,
  GameNotFoundError,
  RoundNotFoundError,
  InvalidTransitionError,
  ConcurrentTransitionError,
  InvalidRoundStateError,
  RoundConflictError,
)
export class DomainExceptionFilter implements ExceptionFilter {
  catch(error: Error, host: ArgumentsHost): void {
    const status =
      error instanceof SessionNotFoundError || error instanceof GameNotFoundError || error instanceof RoundNotFoundError
        ? HttpStatus.NOT_FOUND
        : HttpStatus.CONFLICT
    host.switchToHttp().getResponse<Response>().status(status).json({
      statusCode: status,
      error: status === HttpStatus.NOT_FOUND ? 'Not Found' : 'Conflict',
      message: error.message,
    })
  }
}
