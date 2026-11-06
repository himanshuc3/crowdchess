import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import {
  SessionSettingsSchema,
  type CreateSessionRequest,
  type GameMode,
  type GetSessionResponse,
  type SessionStatus,
} from '@crowdchess/contracts'
import { isTerminal, SessionStateService, type SessionEvent } from '@crowdchess/game-core'
import type { Game, Round, Session } from '@crowdchess/database'
import { PrismaService } from '../prisma/prisma.service.js'

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly state: SessionStateService,
  ) {}

  async create(userId: string, input: CreateSessionRequest) {
    const settings = SessionSettingsSchema.parse(input.settings ?? {})
    const session = await this.state.create({
      streamerUserId: userId,
      mode: input.mode,
      settings,
      youtubeBroadcastId: input.youtubeBroadcastId,
    })
    return { session: toSessionDto(session) }
  }

  async list(userId: string) {
    const sessions = await this.prisma.session.findMany({
      where: { streamerUserId: userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    return { sessions: sessions.map(toSessionDto) }
  }

  async get(userId: string, sessionId: string): Promise<GetSessionResponse> {
    const session = await this.findOwned(userId, sessionId)
    const game = await this.prisma.game.findFirst({ where: { sessionId }, orderBy: { createdAt: 'desc' } })
    const round = game
      ? await this.prisma.round.findFirst({ where: { gameId: game.id }, orderBy: { ply: 'desc' } })
      : null
    return {
      session: toSessionDto(session),
      game: game ? toGameDto(game) : null,
      round: round ? toRoundDto(round) : null,
    }
  }

  /** Applies a streamer-initiated event. Invalid transitions surface as 409 via the domain filter. */
  async control(userId: string, sessionId: string, event: SessionEvent, reason: string) {
    await this.findOwned(userId, sessionId)
    await this.state.apply(sessionId, event, reason)
    const updated = await this.findOwned(userId, sessionId)
    return { session: { id: updated.id, status: updated.status, mode: updated.mode as GameMode } }
  }

  async delete(userId: string, sessionId: string): Promise<void> {
    const session = await this.findOwned(userId, sessionId)
    if (session.status !== 'DRAFT' && !isTerminal(session.status as SessionStatus)) {
      throw new ConflictException(`Session is ${session.status}; stop it before deleting`)
    }
    await this.prisma.session.delete({ where: { id: sessionId } })
  }

  /** The session, or 404 if it does not exist or belongs to someone else (the two look the same). */
  async findOwned(userId: string, sessionId: string): Promise<Session> {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } })
    if (!session || session.streamerUserId !== userId) throw new NotFoundException('Session not found')
    return session
  }
}

function toSessionDto(session: Session) {
  return {
    id: session.id,
    streamerUserId: session.streamerUserId,
    youtubeBroadcastId: session.youtubeBroadcastId,
    mode: session.mode as GameMode,
    status: session.status as SessionStatus,
    settings: SessionSettingsSchema.parse(session.settingsJson ?? {}),
    createdAt: session.createdAt.toISOString(),
    endedAt: session.endedAt?.toISOString() ?? null,
  }
}

function toGameDto(game: Game) {
  return {
    id: game.id,
    platformGameId: game.platformGameId,
    botColor: game.botColor,
    currentFen: game.currentFen,
    status: game.status,
  }
}

function toRoundDto(round: Round) {
  return {
    id: round.id,
    ply: round.ply,
    mode: round.mode as GameMode,
    status: round.status,
    opensAt: round.opensAt.toISOString(),
    closesAt: round.closesAt?.toISOString() ?? null,
    selectedMove: round.selectedMove,
  }
}
