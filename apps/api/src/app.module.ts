import { type DynamicModule, Module } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import type { Config } from '@crowdchess/config'
import { LoggerModule } from 'nestjs-pino'
import { AuthModule } from './auth/auth.module.js'
import { APP_CONFIG, DEFAULT_EVENT_CHANNEL, EVENT_CHANNEL, ORCHESTRATOR_OPTIONS } from './config/config.js'
import { DomainExceptionFilter } from './common/domain-exception.filter.js'
import { EventsModule } from './events/events.module.js'
import { GameModule } from './game/game.module.js'
import { RealtimeModule } from './gateway/realtime.module.js'
import { HealthModule } from './health/health.module.js'
import { OrchestratorModule } from './orchestrator/orchestrator.module.js'
import type { OrchestratorOptions } from './orchestrator/orchestrator.service.js'
import { PrismaModule } from './prisma/prisma.module.js'
import { RedisModule } from './redis/redis.module.js'
import { SessionsModule } from './sessions/sessions.module.js'
import { YoutubeModule } from './youtube/youtube.module.js'

export interface AppModuleOptions {
  config: Config
  /** Pub/sub channel for dashboard events. Tests use a unique one. */
  eventChannel?: string
  logLevel?: string
  orchestrator?: OrchestratorOptions
}

@Module({})
export class AppModule {
  static forRoot(options: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: {
            level: options.logLevel ?? (options.config.NODE_ENV === 'test' ? 'silent' : 'info'),
            // Credentials must never reach the logs.
            redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
          },
        }),
        PrismaModule,
        RedisModule,
        EventsModule,
        AuthModule,
        GameModule,
        OrchestratorModule,
        SessionsModule,
        YoutubeModule,
        RealtimeModule,
        HealthModule,
      ],
      providers: [
        { provide: APP_CONFIG, useValue: options.config },
        { provide: ORCHESTRATOR_OPTIONS, useValue: options.orchestrator ?? {} },
        { provide: EVENT_CHANNEL, useValue: options.eventChannel ?? DEFAULT_EVENT_CHANNEL },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
      ],
      exports: [APP_CONFIG, EVENT_CHANNEL, ORCHESTRATOR_OPTIONS],
      global: true,
    }
  }
}
