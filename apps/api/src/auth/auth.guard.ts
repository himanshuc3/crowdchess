import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { AuthService } from './auth.service.js'

export interface AuthenticatedRequest {
  headers: { authorization?: string; cookie?: string }
  cookies?: Record<string, string>
  user: { id: string }
}

/** Requires a valid session token (Bearer header or cookie) and puts `req.user` in place. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>()
    const userId = this.auth.verify(this.auth.tokenFromRequest(req))
    if (!userId) throw new UnauthorizedException('Authentication required')
    req.user = { id: userId }
    return true
  }
}
