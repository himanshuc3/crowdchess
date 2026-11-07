import { randomBytes } from 'node:crypto'
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import {
  RefreshingTokenProvider,
  YoutubeAuthError,
  YoutubeClient,
  YoutubeError,
  YoutubeOAuth,
  YoutubeRateLimitError,
} from '@crowdchess/adapters-youtube'
import type { Config } from '@crowdchess/config'
import type { Broadcast, ConnectYouTubeResponse, YouTubeCallbackResponse, YouTubeStatusResponse } from '@crowdchess/contracts'
import { APP_CONFIG } from '../config/config.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { RedisService } from '../redis/redis.service.js'
import { AuditService } from '../security/audit.service.js'
import { TokenCipher } from '../security/token-cipher.js'

const STATE_TTL_SECONDS = 10 * 60
const stateKey = (state: string) => `crowdchess:youtube:oauth-state:${state}`

/** YouTube OAuth connection and broadcast listing for a signed-in streamer. */
@Injectable()
export class YoutubeService {
  private readonly logger = new Logger(YoutubeService.name)
  private readonly oauth: YoutubeOAuth | null
  private readonly cipher: TokenCipher | null

  constructor(
    @Inject(APP_CONFIG) private readonly config: Config,
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {
    const { YOUTUBE_CLIENT_ID: clientId, YOUTUBE_CLIENT_SECRET: clientSecret, YOUTUBE_REDIRECT_URI: redirectUri } = config
    this.oauth =
      clientId && clientSecret && redirectUri
        ? new YoutubeOAuth({ clientId, clientSecret, redirectUri, tokenUrl: config.YOUTUBE_TOKEN_URL })
        : null
    this.cipher = config.ENCRYPTION_KEY && config.ENCRYPTION_KEY.length >= 32 ? new TokenCipher(config.ENCRYPTION_KEY) : null
  }

  /** Starts OAuth: records a one-time state for this user and returns Google's consent URL. */
  async connect(userId: string): Promise<ConnectYouTubeResponse> {
    const oauth = this.requireOAuth()
    const state = randomBytes(24).toString('base64url')
    await this.redis.client.set(stateKey(state), userId, 'EX', STATE_TTL_SECONDS)
    return { redirectUrl: oauth.authorizationUrl(state), state }
  }

  /** Checks the callback's `state` belongs to this user and consumes it (single use). */
  async verifyState(userId: string, state: string): Promise<void> {
    const owner = await this.redis.client.getdel(stateKey(state))
    if (owner !== userId) {
      this.audit.record('oauth.state_invalid', { userId, reason: owner ? 'belongs to another user' : 'unknown or expired' })
      throw new BadRequestException('Invalid or expired OAuth state')
    }
  }

  /** Finishes OAuth: exchanges the code, finds the channel, and stores the refresh token encrypted. */
  async completeCallback(userId: string, code: string, state: string): Promise<YouTubeCallbackResponse> {
    const oauth = this.requireOAuth()
    const cipher = this.requireCipher()
    await this.verifyState(userId, state)

    try {
      const tokens = await oauth.exchangeCode(code)
      const channelId = await this.clientFor(oauth, tokens.refreshToken, tokens).getChannelId()
      const encryptedRefreshToken = cipher.encrypt(tokens.refreshToken)
      await this.prisma.youtubeConnection.upsert({
        where: { userId_channelId: { userId, channelId } },
        create: { userId, channelId, encryptedRefreshToken, scopes: tokens.scopes, status: 'ACTIVE' },
        update: { encryptedRefreshToken, scopes: tokens.scopes, status: 'ACTIVE' },
      })
      return { success: true, channelId }
    } catch (err) {
      if (err instanceof YoutubeAuthError) throw new BadRequestException('Google rejected the authorization; please try connecting again')
      throw this.translate(err)
    }
  }

  /**
   * Whether the streamer has a working YouTube connection, and which channel. The channel's display
   * name is looked up live; if YouTube cannot be asked, the connection is still reported (without a name).
   */
  async status(userId: string): Promise<YouTubeStatusResponse> {
    const connection = await this.prisma.youtubeConnection.findFirst({
      where: { userId, status: 'ACTIVE' },
      orderBy: { updatedAt: 'desc' },
    })
    if (!connection) return { connected: false, channelId: null, channelTitle: null }

    let channelTitle: string | null = null
    if (this.oauth && this.cipher) {
      try {
        const client = this.clientFor(this.oauth, this.cipher.decrypt(connection.encryptedRefreshToken))
        channelTitle = (await client.getChannel()).title || null
      } catch (err) {
        this.logger.warn(`Could not read the channel name: ${(err as Error).message}`)
      }
    }
    return { connected: true, channelId: connection.channelId, channelTitle }
  }

  /** The streamer's active and upcoming broadcasts, from their connected channel. */
  async listBroadcasts(userId: string): Promise<{ broadcasts: Broadcast[] }> {
    const oauth = this.requireOAuth()
    const cipher = this.requireCipher()
    const connection = await this.prisma.youtubeConnection.findFirst({
      where: { userId, status: 'ACTIVE' },
      orderBy: { updatedAt: 'desc' },
    })
    if (!connection) throw new ConflictException('Connect a YouTube channel first')

    try {
      const client = this.clientFor(oauth, cipher.decrypt(connection.encryptedRefreshToken))
      const broadcasts = await client.listBroadcasts()
      return { broadcasts: broadcasts.filter((b) => b.status !== 'completed') }
    } catch (err) {
      if (err instanceof YoutubeAuthError) {
        // Access was revoked (or never valid): remember that so the dashboard can ask to reconnect.
        await this.prisma.youtubeConnection.update({ where: { id: connection.id }, data: { status: 'REVOKED' } })
        throw new UnauthorizedException('YouTube access was revoked; connect your channel again')
      }
      throw this.translate(err)
    }
  }

  /** A YouTube client for a user's stored refresh token. Used by chat ingestion as well. */
  async clientForUser(userId: string): Promise<YoutubeClient | null> {
    if (!this.oauth || !this.cipher) return null
    const connection = await this.prisma.youtubeConnection.findFirst({ where: { userId, status: 'ACTIVE' }, orderBy: { updatedAt: 'desc' } })
    return connection ? this.clientFor(this.oauth, this.cipher.decrypt(connection.encryptedRefreshToken)) : null
  }

  private clientFor(
    oauth: YoutubeOAuth,
    refreshToken: string,
    initial?: { accessToken: string; expiresAt: Date },
  ): YoutubeClient {
    return new YoutubeClient({
      tokens: new RefreshingTokenProvider(oauth, refreshToken, { initial }),
      baseUrl: this.config.YOUTUBE_API_BASE_URL,
    })
  }

  private requireOAuth(): YoutubeOAuth {
    if (!this.oauth) throw new ServiceUnavailableException('YouTube integration is not configured')
    return this.oauth
  }

  private requireCipher(): TokenCipher {
    if (!this.cipher) throw new ServiceUnavailableException('ENCRYPTION_KEY is not configured, so YouTube tokens cannot be stored')
    return this.cipher
  }

  /** Google trouble is a gateway problem for our callers, not an internal error. */
  private translate(err: unknown): Error {
    if (err instanceof YoutubeRateLimitError) return new ServiceUnavailableException('YouTube is rate limiting requests; try again later')
    if (err instanceof YoutubeError) {
      this.logger.warn(`YouTube request failed: ${err.message}`)
      return new ServiceUnavailableException('YouTube is unavailable right now')
    }
    return err as Error
  }
}
