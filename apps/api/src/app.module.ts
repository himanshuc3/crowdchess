import { type DynamicModule, Module } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import type { Config } from '@crowdchess/config'
import { LoggerModule, type Params } from 'nestjs-pino'
import { stdSerializers, type DestinationStream } from 'pino'
import type { IncomingMessage } from 'node:http'
import { AuthModule } from './auth/auth.module.js'
import { APP_CONFIG, DEFAULT_EVENT_CHANNEL, EVENT_CHANNEL, ORCHESTRATOR_OPTIONS } from './config/config.js'
import { DomainExceptionFilter } from './common/domain-exception.filter.js'
import { EventsModule } from './events/events.module.js'
import { GameModule } from './game/game.module.js'
import { RealtimeModule } from './gateway/realtime.module.js'
import { GateModule } from './gate/gate.module.js'
import { HealthModule } from './health/health.module.js'
import { LichessModule } from './lichess/lichess.module.js'
import { OrchestratorModule } from './orchestrator/orchestrator.module.js'
import type { OrchestratorOptions } from './orchestrator/orchestrator.service.js'
import { PrismaModule } from './prisma/prisma.module.js'
import { RedisModule } from './redis/redis.module.js'
import { RATE_LIMIT_POLICIES, RATE_LIMIT_PREFIX, type PolicyName, type RateLimitPolicy } from './security/rate-limit.js'
import { SecurityModule } from './security/security.module.js'
import { ALLOWED_ORIGINS, allowedOrigins } from './security/origins.js'
import { SessionsModule } from './sessions/sessions.module.js'
import { YoutubeModule } from './youtube/youtube.module.js'

export interface AppModuleOptions {
  config: Config
  /** Pub/sub channel for dashboard events. Tests use a unique one. */
  eventChannel?: string
  logLevel?: string
  /** Where log lines go (default: stdout). Tests capture them here. */
  logStream?: NodeJS.WritableStream
  orchestrator?: OrchestratorOptions
  /** Replaces named request-rate policies (tests lower them). */
  rateLimits?: Partial<Record<PolicyName, RateLimitPolicy>>
  /** Redis key prefix for the limiters; tests give each app its own so they never share counters. */
  rateLimitPrefix?: string
  /** Browser origins allowed to use the session cookie; replaces CORS_ORIGINS. */
  corsOrigins?: string[]
}

function pinoOptions(options: AppModuleOptions): Params['pinoHttp'] {
  const http = {
    level: options.logLevel ?? (options.config.NODE_ENV === 'test' ? 'silent' : 'info'),
    // Credentials must never reach the logs.
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    // Query strings carry one-time OAuth codes and states; the path is all the log needs.
    serializers: {
      req: (req: IncomingMessage & { id?: unknown }) => {
        const std = stdSerializers.req(req)
        return { id: req.id, method: std.method, url: std.url?.split('?')[0], headers: std.headers, remoteAddress: std.remoteAddress, remotePort: std.remotePort }
      },
    },
  }
  return options.logStream ? [http, options.logStream as unknown as DestinationStream] : http
}

@Module({})
export class AppModule {
  static forRoot(options: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot({ pinoHttp: pinoOptions(options) }),
        PrismaModule,
        RedisModule,
        SecurityModule,
        EventsModule,
        AuthModule,
        GameModule,
        OrchestratorModule,
        SessionsModule,
        LichessModule,
        YoutubeModule,
        RealtimeModule,
        HealthModule,
        GateModule,
      ],
      providers: [
        { provide: APP_CONFIG, useValue: options.config },
        { provide: ORCHESTRATOR_OPTIONS, useValue: options.orchestrator ?? {} },
        { provide: RATE_LIMIT_POLICIES, useValue: options.rateLimits ?? {} },
        { provide: RATE_LIMIT_PREFIX, useValue: options.rateLimitPrefix },
        { provide: EVENT_CHANNEL, useValue: options.eventChannel ?? DEFAULT_EVENT_CHANNEL },
        { provide: ALLOWED_ORIGINS, useValue: allowedOrigins(options.config, options.corsOrigins) },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
      ],
      exports: [APP_CONFIG, EVENT_CHANNEL, ORCHESTRATOR_OPTIONS, RATE_LIMIT_POLICIES, RATE_LIMIT_PREFIX, ALLOWED_ORIGINS],
      global: true,
    }
  }
}
