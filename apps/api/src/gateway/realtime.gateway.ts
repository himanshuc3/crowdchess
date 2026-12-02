import type { IncomingMessage } from 'node:http'
import { Inject, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets'
import { z } from 'zod'
import type { WebSocket } from 'ws'
import { AuthService, parseCookie, SESSION_COOKIE } from '../auth/auth.service.js'
import { EventBus } from '../events/event-bus.service.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { AuditService } from '../security/audit.service.js'
import { ALLOWED_ORIGINS, normalizeOrigin } from '../security/origins.js'

const SubscribeSchema = z.object({ sessionId: z.string().uuid() })

/** WebSocket close codes (4000-4999 are application defined). */
export const WS_CLOSE_UNAUTHORIZED = 4401
/** The page that opened the socket is not one of ours. */
export const WS_CLOSE_FORBIDDEN_ORIGIN = 4403

interface ClientState {
  userId: string
  sessions: Set<string>
}

/**
 * Dashboard WebSocket at `/ws`.
 *
 * A client authenticates when it connects, with the session cookie only (a token in the URL would
 * end up in proxy and access logs), then sends `{"event":"subscribe","data":{"sessionId":"..."}}`
 * for each session it owns. Events from the event bus are forwarded only to clients subscribed to
 * that event's session.
 *
 * Browsers attach the cookie to a WebSocket opened by any page, and WebSockets are not covered by
 * CORS, so an upgrade whose `Origin` is not one of ours is refused (cross-site WebSocket hijacking).
 * A request with no `Origin` did not come from a browser page and has no ambient cookie to abuse.
 */
@WebSocketGateway({ path: '/ws' })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeGateway.name)
  private readonly clients = new Map<WebSocket, ClientState>()
  private off?: () => void

  private readonly origins: Set<string>

  constructor(
    private readonly auth: AuthService,
    private readonly bus: EventBus,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ALLOWED_ORIGINS) origins: string[],
  ) {
    this.origins = new Set(origins)
  }

  onModuleInit(): void {
    this.off = this.bus.subscribe((event) => {
      const payload = JSON.stringify(event)
      for (const [socket, state] of this.clients) {
        if (state.sessions.has(event.sessionId) && socket.readyState === socket.OPEN) socket.send(payload)
      }
    })
  }

  onModuleDestroy(): void {
    this.off?.()
  }

  handleConnection(client: WebSocket, request: IncomingMessage): void {
    const origin = request.headers.origin
    if (origin && !this.origins.has(normalizeOrigin(origin))) {
      this.audit.record('ws.origin_blocked', { origin })
      client.close(WS_CLOSE_FORBIDDEN_ORIGIN, 'origin not allowed')
      return
    }
    const userId = this.auth.verify(parseCookie(request.headers.cookie, SESSION_COOKIE))
    if (!userId) {
      client.close(WS_CLOSE_UNAUTHORIZED, 'unauthorized')
      return
    }
    this.clients.set(client, { userId, sessions: new Set() })
  }

  handleDisconnect(client: WebSocket): void {
    this.clients.delete(client)
  }

  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() client: WebSocket, @MessageBody() body: unknown) {
    const state = this.clients.get(client)
    if (!state) return { event: 'error', data: { message: 'unauthorized' } }
    const parsed = SubscribeSchema.safeParse(body)
    if (!parsed.success) return { event: 'error', data: { message: 'sessionId must be a UUID' } }

    const session = await this.prisma.session.findUnique({
      where: { id: parsed.data.sessionId },
      select: { streamerUserId: true },
    })
    if (!session || session.streamerUserId !== state.userId) {
      return { event: 'error', data: { message: 'session not found' } }
    }
    state.sessions.add(parsed.data.sessionId)
    this.logger.debug(`client subscribed to ${parsed.data.sessionId}`)
    return { event: 'subscribed', data: { sessionId: parsed.data.sessionId } }
  }

  @SubscribeMessage('unsubscribe')
  unsubscribe(@ConnectedSocket() client: WebSocket, @MessageBody() body: unknown) {
    const parsed = SubscribeSchema.safeParse(body)
    if (parsed.success) this.clients.get(client)?.sessions.delete(parsed.data.sessionId)
    return { event: 'unsubscribed', data: { sessionId: parsed.success ? parsed.data.sessionId : null } }
  }
}
