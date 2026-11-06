import { Global, Module } from '@nestjs/common'
import { OrchestratorService } from './orchestrator.service.js'

@Global()
@Module({ providers: [OrchestratorService], exports: [OrchestratorService] })
export class OrchestratorModule {}
