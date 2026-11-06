import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { PrismaClient } from '@crowdchess/database'
import { APP_CONFIG } from '../config/config.js'
import type { Config } from '@crowdchess/config'

/** The Prisma client as a Nest provider, connected on startup and closed on shutdown. */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(APP_CONFIG) config: Config) {
    super({ datasourceUrl: config.DATABASE_URL })
  }

  async onModuleInit(): Promise<void> {
    await this.$connect()
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect()
  }
}
