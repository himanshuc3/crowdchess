import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import {
  SessionSettingsSchema,
  type CreateSessionRequest,
  type GameMode,
  type GetSessionResponse,
  type SessionStatus,
} from '@crowdchess/contracts'
import { aggregateCandidates, ConcurrentTransitionError, isTerminal, ScoreService, SessionStateService, type SessionEvent } from '@crowdchess/game-core'
import { replayMoves } from '@crowdchess/chess'
import type { Game, Round, Session } from '@crowdchess/database'
import { ResumeBlockedError } from '../orchestrator/game-loop.js'
import { OrchestratorService } from '../orchestrator/orchestrator.service.js'
import { PrismaService } from '../prisma/prisma.service.js'
import { AuditService } from '../security/audit.service.js'
import { sanitizeDisplayName } from '../security/sanitize.js'

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly state: SessionStateService,
    private readonly orchestrator: OrchestratorService,
    private readonly scores: ScoreService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Creates a session. The streamer must have proved their Lichess account first: the bot accepts
   * a challenge only from that account, which is filled in here from the user, whatever the request says.
   */
  async create(userId: string, input: CreateSessionRequest) {
    const lichessUsername = await this.verifiedLichessUsername(userId)
    const settings = SessionSettingsSchema.parse({ ...(input.settings ?? {}), streamerLichessUsername: lichessUsername })
    const session = await this.state.create({
      streamerUserId: userId,
      mode: input.mode,
      settings,
      youtubeBroadcastId: input.youtubeBroadcastId,
      youtubeBroadcastTitle: input.youtubeBroadcastTitle ? sanitizeDisplayName(input.youtubeBroadcastTitle, 150) || undefined : undefined,
    })
    return { session: toSessionDto(session) }
  }

  private async verifiedLichessUsername(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { lichessUserId: true, lichessUsername: true } })
    if (!user?.lichessUserId || !user.lichessUsername) {
      throw new ConflictException('Verify your Lichess account first, so the bot knows whose challenge to accept')
    }
    return user.lichessUsername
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
      game: game ? { ...toGameDto(game), moveList: await this.moveList(game.id) } : null,
      round: round ? await this.roundDto(round) : null,
      leaderboard: await this.scores.leaderboard(sessionId),
    }
  }

  /**
   * Applies a streamer-initiated event and reports the status that event produced (not whatever
   * the game loop has moved the session to since). Invalid transitions surface as 409 via the
   * domain filter. If the game loop changes the session between our read and write, the event is
   * validated again against the new state, so a click is not rejected by a race it cannot see.
   */
  async control(userId: string, sessionId: string, event: SessionEvent, reason: string) {
    const owned = await this.findOwned(userId, sessionId)
    if (event.type === 'START' && owned.status === 'DRAFT') {
      // The account may have changed (verified again) since the session was created: use the current one.
      const lichessUsername = await this.verifiedLichessUsername(userId)
      const settings = SessionSettingsSchema.parse({ ...((owned.settingsJson as object | null) ?? {}), streamerLichessUsername: lichessUsername })
      await this.prisma.session.updateMany({ where: { id: sessionId, status: 'DRAFT' }, data: { settingsJson: settings } })
    }
    for (let attempt = 1; ; attempt++) {
      try {
        const record = await this.state.apply(sessionId, event, reason)
        return { session: { id: sessionId, status: record.to, mode: record.mode } }
      } catch (err) {
        if (!(err instanceof ConcurrentTransitionError) || attempt >= 3) throw err
      }
    }
  }

  /**
   * The moves so far in standard notation, from the last position Lichess reported. Replayed from
   * the standard starting position; if the stored moves don't replay (a custom start), it is empty
   * rather than wrong.
   */
  private async moveList(gameId: string): Promise<string[]> {
    const last = await this.prisma.gameEvent.findFirst({
      where: { gameId, eventType: { in: ['GAME_FULL', 'GAME_STATE'] } },
      orderBy: { createdAt: 'desc' },
    })
    const moves = (last?.payloadJson as { moves?: unknown } | null)?.moves
    if (!Array.isArray(moves) || !moves.every((m) => typeof m === 'string')) return []
    try {
      return replayMoves(null, moves as string[]).san
    } catch {
      return []
    }
  }

  private async roundDto(round: Round) {
    const rows = await this.prisma.moveCandidate.findMany({ where: { roundId: round.id, valid: true }, orderBy: { createdAt: 'asc' } })
    const candidates = aggregateCandidates(rows).map(({ candidateId, canonicalUci, san, submissionCount }) => ({ candidateId, canonicalUci, san, submissionCount }))
    const json = round.resultJson
    return {
      ...toRoundDto(round),
      extended: !!json && typeof json === 'object' && !Array.isArray(json) && json.extended === true,
      candidates,
      totalSubmissions: candidates.reduce((sum, c) => sum + c.submissionCount, 0),
    }
  }

  /** Resumes a paused session; the orchestrator supplies whose turn it is. */
  async resume(userId: string, sessionId: string) {
    await this.findOwned(userId, sessionId)
    try {
      await this.orchestrator.resume(sessionId)
    } catch (err) {
      if (err instanceof ResumeBlockedError) throw new ConflictException(err.message)
      throw err
    }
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
    if (!session || session.streamerUserId !== userId) {
      if (session) this.audit.record('session.access_denied', { userId, sessionId })
      throw new NotFoundException('Session not found')
    }
    return session
  }
}

function toSessionDto(session: Session) {
  return {
    id: session.id,
    streamerUserId: session.streamerUserId,
    youtubeBroadcastId: session.youtubeBroadcastId,
    youtubeBroadcastTitle: session.youtubeBroadcastTitle,
    mode: session.mode as GameMode,
    status: session.status as SessionStatus,
    settings: SessionSettingsSchema.parse(session.settingsJson ?? {}),
    createdAt: session.createdAt.toISOString(),
    startedAt: session.startedAt?.toISOString() ?? null,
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
