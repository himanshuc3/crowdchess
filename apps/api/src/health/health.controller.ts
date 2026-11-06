import { Controller, Get, HttpStatus, Res } from '@nestjs/common'
import type { Response } from 'express'
import { checkPostgres, checkRedis } from '../infra/health.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { RedisService } from '../redis/redis.service.js'

@Controller('api/health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  async health(@Res({ passthrough: true }) res: Response) {
    const [postgres, redis] = await Promise.all([checkPostgres(this.prisma), checkRedis(this.redis.client)])
    const ok = postgres.ok && redis.ok
    res.status(ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE)
    return { status: ok ? 'ok' : 'degraded', postgres, redis }
  }
}
