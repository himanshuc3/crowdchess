import { randomBytes } from 'node:crypto'
import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { createPkce, LichessAuthError, LichessError, LichessOAuth } from '@crowdchess/adapters-lichess'
import type { Config } from '@crowdchess/config'
import type { AuthUser } from '@crowdchess/contracts'
import { toAuthUser } from '../auth/auth.controller.js'
import { APP_CONFIG } from '../config/config.js'
import { OrchestratorService } from '../orchestrator/orchestrator.service.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { RedisService } from '../redis/redis.service.js'
import { AuditService } from '../security/audit.service.js'

const STATE_TTL_SECONDS = 10 * 60
const stateKey = (state: string) => `crowdchess:lichess:verify-state:${state}`

/**
 * Proves which Lichess account a streamer controls, with Lichess OAuth (PKCE). The bot accepts
 * challenges only from that account, so nobody else can take over a waiting session.
 *
 * No Lichess token is kept: the code is exchanged, the account read, and the token revoked. The
 * PKCE verifier waits in Redis with the one-time state, tied to the user who started.
 */
@Injectable()
export class LichessVerificationService {
  private readonly logger = new Logger(LichessVerificationService.name)
  private readonly oauth: LichessOAuth | null

  constructor(
    @Inject(APP_CONFIG) config: Config,
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly orchestrator: OrchestratorService,
  ) {
    this.oauth = config.LICHESS_REDIRECT_URI
      ? new LichessOAuth({
          clientId: config.LICHESS_OAUTH_CLIENT_ID ?? 'crowdchess',
          redirectUri: config.LICHESS_REDIRECT_URI,
          baseUrl: config.LICHESS_BASE_URL,
          authUrl: config.LICHESS_OAUTH_URL,
        })
      : null
  }

  /** Starts verification: Lichess's consent URL, with the streamer's current username as a hint. */
  async start(userId: string): Promise<{ redirectUrl: string }> {
    const oauth = this.requireOAuth()
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { lichessUsername: true } })
    const state = randomBytes(24).toString('base64url')
    const pkce = createPkce()
    await this.redis.client.set(stateKey(state), JSON.stringify({ userId, verifier: pkce.verifier }), 'EX', STATE_TTL_SECONDS)
    return { redirectUrl: oauth.authorizationUrl({ state, challenge: pkce.challenge, username: user.lichessUsername ?? undefined }) }
  }

  /** Finishes verification: records the Lichess account on the user who started it. */
  async complete(userId: string, code: string, state: string): Promise<AuthUser> {
    const oauth = this.requireOAuth()
    const stored = await this.redis.client.getdel(stateKey(state))
    const pending = stored ? (JSON.parse(stored) as { userId: string; verifier: string }) : null
    if (!pending || pending.userId !== userId) {
      this.audit.record('oauth.state_invalid', { flow: 'lichess', userId, reason: pending ? 'belongs to another user' : 'unknown or expired' })
      throw new BadRequestException('Invalid or expired verification; please verify your Lichess account again')
    }

    let account: { id: string; username: string }
    try {
      account = await oauth.verifyAccount(code, pending.verifier)
    } catch (err) {
      if (err instanceof LichessAuthError) {
        this.audit.record('lichess.verify_failed', { userId, reason: err.message })
        throw new BadRequestException('Lichess did not confirm the account; please try again')
      }
      if (err instanceof LichessError) {
        this.logger.warn(`Lichess verification failed: ${err.message}`)
        throw new ServiceUnavailableException('Lichess is unavailable right now; please try again shortly')
      }
      throw err
    }

    // Proving the bot's own account would let the bot "challenge itself"; it is never the streamer.
    const bot = await this.orchestrator.botUsername()
    if (bot && bot.toLowerCase() === account.id.toLowerCase()) {
      throw new BadRequestException('That is the CrowdChess bot’s account. Sign in to Lichess with your own account.')
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { lichessUserId: account.id.toLowerCase(), lichessUsername: account.username, lichessVerifiedAt: new Date() },
    })
    this.audit.record('lichess.verified', { userId, lichessUserId: account.id.toLowerCase() })
    return toAuthUser(user)
  }

  private requireOAuth(): LichessOAuth {
    if (!this.oauth) throw new ServiceUnavailableException('Lichess verification is not configured on this server (LICHESS_REDIRECT_URI)')
    return this.oauth
  }
}
