import { randomBytes } from 'node:crypto'
import {
  BadRequestException,
  Inject,
  Injectable,
  NotImplementedException,
  ServiceUnavailableException,
} from '@nestjs/common'
import type { Config } from '@crowdchess/config'
import type { ConnectYouTubeResponse } from '@crowdchess/contracts'
import { APP_CONFIG } from '../config/config.js'
import { RedisService } from '../redis/redis.service.js'

const STATE_TTL_SECONDS = 10 * 60
const stateKey = (state: string) => `crowdchess:youtube:oauth-state:${state}`
const SCOPE = 'https://www.googleapis.com/auth/youtube.readonly'

/**
 * YouTube OAuth entry points. The CSRF `state` handling is complete here; exchanging the code for
 * tokens and listing broadcasts need the YouTube adapter and arrive in Tasks 11 and 14.
 */
@Injectable()
export class YoutubeService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: Config,
    private readonly redis: RedisService,
  ) {}

  /** Starts OAuth: records a one-time state for this user and returns Google's consent URL. */
  async connect(userId: string): Promise<ConnectYouTubeResponse> {
    const { YOUTUBE_CLIENT_ID: clientId, YOUTUBE_REDIRECT_URI: redirectUri } = this.config
    if (!clientId || !redirectUri) throw new ServiceUnavailableException('YouTube integration is not configured')

    const state = randomBytes(24).toString('base64url')
    await this.redis.client.set(stateKey(state), userId, 'EX', STATE_TTL_SECONDS)

    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      state,
    }).toString()
    return { redirectUrl: url.toString(), state }
  }

  /** Checks the callback's `state` belongs to this user and consumes it (single use). */
  async verifyState(userId: string, state: string): Promise<void> {
    const owner = await this.redis.client.getdel(stateKey(state))
    if (owner !== userId) throw new BadRequestException('Invalid or expired OAuth state')
  }

  async completeCallback(userId: string, _code: string, state: string): Promise<never> {
    await this.verifyState(userId, state)
    throw new NotImplementedException('Token exchange is implemented with the YouTube adapter (Task 11)')
  }

  listBroadcasts(): never {
    throw new NotImplementedException('Broadcast listing is implemented with the YouTube adapter (Task 11)')
  }
}
