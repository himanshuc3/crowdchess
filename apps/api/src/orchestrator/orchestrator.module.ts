import { Global, Module } from '@nestjs/common'
import { ChatIngestionService } from '../ingestion/chat-ingestion.service.js'
import { YoutubeModule } from '../youtube/youtube.module.js'
import { OrchestratorService } from './orchestrator.service.js'

@Global()
@Module({ imports: [YoutubeModule], providers: [ChatIngestionService, OrchestratorService], exports: [OrchestratorService, ChatIngestionService] })
export class OrchestratorModule {}
