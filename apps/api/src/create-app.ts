import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { WsAdapter } from '@nestjs/platform-ws'
import type { Config } from '@crowdchess/config'
import cookieParser from 'cookie-parser'
import { Logger } from 'nestjs-pino'
import { AppModule } from './app.module.js'
import type { OrchestratorOptions } from './orchestrator/orchestrator.service.js'

export interface CreateAppOptions {
  config: Config
  eventChannel?: string
  logLevel?: string
  orchestrator?: OrchestratorOptions
  /** Origins allowed to call the API from a browser (the dashboard). */
  corsOrigins?: string[]
}

/** Builds the application with everything main.ts and the tests share. Does not listen. */
export async function createApp(options: CreateAppOptions): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(options), { bufferLogs: true })
  app.useLogger(app.get(Logger))
  app.use(cookieParser())
  app.enableCors({ origin: options.corsOrigins ?? ['http://localhost:5173'], credentials: true })
  app.useWebSocketAdapter(new WsAdapter(app))
  app.enableShutdownHooks()
  return app
}
