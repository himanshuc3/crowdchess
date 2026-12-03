import { Module } from '@nestjs/common'
import { GoogleSignInController } from './google-signin.controller.js'
import { YoutubeController } from './youtube.controller.js'
import { YoutubeService } from './youtube.service.js'

@Module({ controllers: [YoutubeController, GoogleSignInController], providers: [YoutubeService], exports: [YoutubeService] })
export class YoutubeModule {}
