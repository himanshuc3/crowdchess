import { Module } from '@nestjs/common'
import { LichessController } from './lichess.controller.js'

@Module({ controllers: [LichessController] })
export class LichessModule {}
