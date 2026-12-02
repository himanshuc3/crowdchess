import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { WsAdapter } from '@nestjs/platform-ws'
import type { Config } from '@crowdchess/config'
import cookieParser from 'cookie-parser'
import { Logger } from 'nestjs-pino'
import { AppModule, type AppModuleOptions } from './app.module.js'
import { AuditService } from './security/audit.service.js'
import { csrfProtection, securityHeaders } from './security/http-security.js'
import type { OrchestratorOptions } from './orchestrator/orchestrator.service.js'

export interface CreateAppOptions {
  config: Config
  eventChannel?: string
  logLevel?: string
  logStream?: NodeJS.WritableStream
  orchestrator?: OrchestratorOptions
  /** Origins allowed to call the API from a browser (the dashboard). */
  corsOrigins?: string[]
  rateLimits?: AppModuleOptions['rateLimits']
  rateLimitPrefix?: string
}

/** Builds the application with everything main.ts and the tests share. Does not listen. */
export async function createApp(options: CreateAppOptions): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(options), { bufferLogs: true })
  app.useLogger(app.get(Logger))
  const origins = options.corsOrigins ?? options.config.CORS_ORIGINS?.split(',').map((o) => o.trim()).filter(Boolean) ?? ['http://localhost:3000']
  app.disable('x-powered-by')
  // Behind nginx (or a load balancer) the socket address is the proxy's. Trusting exactly the
  // configured number of hops makes req.ip the client's, so rate limits and audit see real callers.
  if (options.config.TRUST_PROXY !== undefined) app.set('trust proxy', options.config.TRUST_PROXY)
  app.useBodyParser('json', { limit: '100kb' }) // every body is a few fields; refuse anything bigger
  app.use(securityHeaders(options.config.NODE_ENV === 'production'))
  app.use(cookieParser())
  app.use(csrfProtection(origins, app.get(AuditService)))
  app.enableCors({ origin: origins, credentials: true })
  app.useWebSocketAdapter(new WsAdapter(app))
  app.enableShutdownHooks()
  return app
}
