import { Global, Module, type OnModuleDestroy, type OnModuleInit, Inject } from '@nestjs/common'
import { GameManager, MoveOutbox, ScoreService, SessionStateService, toSessionUpdatedEvent } from '@crowdchess/game-core'
import { EventBus } from '../events/event-bus.service.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { RedisService } from '../redis/redis.service.js'
import { RedisRoundTimer } from './redis-round-timer.js'

const ROUND_TIMER = Symbol('ROUND_TIMER')

/**
 * Provides the game-core services and forwards what they report to the event bus, so every
 * committed session transition and round change reaches dashboards.
 */
@Global()
@Module({
  providers: [
    { provide: SessionStateService, inject: [PrismaService], useFactory: (prisma: PrismaService) => new SessionStateService(prisma) },
    { provide: ScoreService, inject: [PrismaService], useFactory: (prisma: PrismaService) => new ScoreService(prisma) },
    { provide: MoveOutbox, inject: [PrismaService], useFactory: (prisma: PrismaService) => new MoveOutbox(prisma) },
    { provide: ROUND_TIMER, inject: [RedisService], useFactory: (redis: RedisService) => new RedisRoundTimer(redis.client) },
    { provide: GameManager, inject: [PrismaService, ROUND_TIMER], useFactory: (prisma: PrismaService, timer: RedisRoundTimer) => new GameManager(prisma, timer) },
  ],
  exports: [SessionStateService, GameManager, MoveOutbox, ScoreService],
})
export class GameModule implements OnModuleInit, OnModuleDestroy {
  private readonly unsubscribe: (() => void)[] = []

  constructor(
    private readonly state: SessionStateService,
    private readonly manager: GameManager,
    private readonly bus: EventBus,
    @Inject(ROUND_TIMER) private readonly timer: RedisRoundTimer,
  ) {}

  onModuleInit(): void {
    this.unsubscribe.push(
      this.state.onTransition((record) => void this.bus.publish(toSessionUpdatedEvent(record))),
      this.manager.onEvent((event) => void this.bus.publish(event)),
    )
  }

  onModuleDestroy(): void {
    for (const off of this.unsubscribe) off()
    this.timer.stopAll()
  }
}
