import { Controller, Get, UseGuards } from '@nestjs/common'
import { AuthGuard } from '../auth/auth.guard.js'
import { OrchestratorService } from '../orchestrator/orchestrator.service.js'

@Controller('api/lichess')
@UseGuards(AuthGuard)
export class LichessController {
  constructor(private readonly orchestrator: OrchestratorService) {}

  /** The bot's Lichess username: who the streamer challenges to start the game. */
  @Get('bot')
  async bot() {
    return { username: await this.orchestrator.botUsername() }
  }
}
