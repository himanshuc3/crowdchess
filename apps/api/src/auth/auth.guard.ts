import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { AuditService } from '../security/audit.service.js'
import { AuthService } from './auth.service.js'

export interface AuthenticatedRequest {
  headers: { authorization?: string; cookie?: string }
  cookies?: Record<string, string>
  user: { id: string }
}

/** Requires a valid session token (Bearer header or cookie) and puts `req.user` in place. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>()
    const userId = this.auth.verify(this.auth.tokenFromRequest(req))
    if (!userId) {
      this.audit.record('auth.rejected', { path: (context.switchToHttp().getRequest<{ path?: string }>().path ?? '') })
      throw new UnauthorizedException('Authentication required')
    }
    req.user = { id: userId }
    return true
  }
}
