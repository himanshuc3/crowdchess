import type { IncomingMessage } from 'node:http'
import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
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

const SubscribeSchema = z.object({ sessionId: z.string().uuid() })

/** WebSocket close codes (4000-4999 are application defined). */
export const WS_CLOSE_UNAUTHORIZED = 4401

interface ClientState {
  userId: string
  sessions: Set<string>
}

/**
 * Dashboard WebSocket at `/ws`.
 *
 * A client authenticates when it connects (session cookie, or `?token=`), then sends
 * `{"event":"subscribe","data":{"sessionId":"..."}}` for each session it owns. Events from the
 * event bus are forwarded only to clients subscribed to that event's session.
 */
@WebSocketGateway({ path: '/ws' })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeGateway.name)
  private readonly clients = new Map<WebSocket, ClientState>()
  private off?: () => void

  constructor(
    private readonly auth: AuthService,
    private readonly bus: EventBus,
    private readonly prisma: PrismaService,
  ) {}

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
    const url = new URL(request.url ?? '/', 'http://localhost')
    const token = url.searchParams.get('token') ?? parseCookie(request.headers.cookie, SESSION_COOKIE)
    const userId = this.auth.verify(token)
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
