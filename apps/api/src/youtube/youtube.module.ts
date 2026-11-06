import { Module } from '@nestjs/common'
import { YoutubeController } from './youtube.controller.js'
import { YoutubeService } from './youtube.service.js'

@Module({ controllers: [YoutubeController], providers: [YoutubeService], exports: [YoutubeService] })
export class YoutubeModule {}
