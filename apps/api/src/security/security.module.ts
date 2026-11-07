import { Global, Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { AuditService } from './audit.service.js'
import { RateLimitGuard } from './rate-limit.js'

@Global()
@Module({
  providers: [AuditService, { provide: APP_GUARD, useClass: RateLimitGuard }],
  exports: [AuditService],
})
export class SecurityModule {}
