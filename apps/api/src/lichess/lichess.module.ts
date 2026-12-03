import { Module } from '@nestjs/common'
import { LichessVerificationService } from './lichess-verification.service.js'
import { LichessController } from './lichess.controller.js'

@Module({ controllers: [LichessController], providers: [LichessVerificationService] })
export class LichessModule {}
