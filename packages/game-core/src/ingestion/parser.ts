import { validateMove, type MoveNotation, type MoveRejectionReason } from '@crowdchess/chess'
import type { SubmissionResult } from '@crowdchess/contracts'
import { SlidingWindowRateLimiter, type RateLimitOptions } from './rate-limiter.js'

/** A chat message as the parser sees it. */
export interface ChatSubmissionInput {
  /** The platform's message id: the idempotency key. */
  messageId: string
  viewerId: string
  viewerDisplayName?: string
  text: string
  publishedAt: Date
}

export interface ParseContext {
  /** The position the move must be legal in. */
  fen: string
}

export interface ParsedSubmission {
  ok: true
  kind: 'MOVE'
  messageId: string
  viewerId: string
  viewerDisplayName: string
  publishedAt: Date
  /** The viewer's text exactly as sent. */
  rawText: string
  canonicalUci: string
  san: string
  notation: MoveNotation
  /** True if the viewer used an explicit command prefix such as `!move`. */
  usedPrefix: boolean
}

/** A vote for one of the round's candidates, by its number on the dashboard or by naming the move. */
export interface ParsedVote {
  ok: true
  kind: 'VOTE'
  messageId: string
  viewerId: string
  viewerDisplayName: string
  publishedAt: Date
  rawText: string
  target: { type: 'index'; index: number } | { type: 'move'; canonicalUci: string; san: string }
}

export type RejectionReason =
  | 'NOT_A_MOVE' // ordinary chat
  | 'DUPLICATE_MESSAGE'
  | 'RATE_LIMITED'
  | MoveRejectionReason

export interface Rejection {
  ok: false
  messageId: string
  viewerId: string
  reason: RejectionReason
  message: string
  /**
   * True for ordinary chatter that was never an attempt at a move. Such messages deserve no
   * feedback and no record; everything else was an attempt and may get a reply.
   */
  ignorable: boolean
  retryAfterMs?: number
}

export type ParseResult = ParsedSubmission | ParsedVote | Rejection

export interface ChatCommandParserOptions {
  /** Defaults to 5 attempts per viewer per 10 seconds. */
  rateLimit?: Pick<RateLimitOptions, 'maxEvents' | 'windowMs'>
  /** Message ids remembered for duplicate detection. */
  seenCapacity?: number
  now?: () => number
}

/** Anything longer cannot be a move; checked before any other work so huge messages cost nothing. */
const MAX_MESSAGE_LENGTH = 100
const MAX_MOVE_LENGTH = 12
/** Explicit command prefixes: the viewer clearly means a move. */
const EXPLICIT_PREFIX = /^(?:[!/](?:move|m|play)\b[:\s]*|(?:move|play)\b[:\s]+)/i
/** A bare `!` is shorthand, but also how other chat bots' commands start (`!clip`), so it proves nothing. */
const BANG_PREFIX = /^!\s*/
const ZERO_WIDTH = /[​-‍⁠﻿]/g
const MOVE_CHARS = /^[A-Za-z0-9=+#!?-]+$/

/**
 * Turns chat messages into move submissions.
 *
 * It accepts SAN (`Nf3`, `exd5`, `O-O`, `e8=Q`) and UCI (`e2e4`), bare or after a prefix
 * (`!move e4`, `!e4`, `/m Nf3`, `play e4`). The message must be the move and nothing else, so
 * ordinary conversation ("I think e4 is best") is never mistaken for one. Moves are resolved
 * against the given position and returned as canonical UCI.
 *
 * Each parser instance remembers message ids (a repeated id is rejected, whatever it says) and
 * rate-limits viewers. Chatter does not count against a viewer's allowance; attempts at moves do,
 * valid or not.
 */
export class ChatCommandParser {
  private readonly seen = new Map<string, true>()
  private readonly seenCapacity: number
  private readonly limiter: SlidingWindowRateLimiter

  constructor(options: ChatCommandParserOptions = {}) {
    this.seenCapacity = options.seenCapacity ?? 10_000
    this.limiter = new SlidingWindowRateLimiter({
      maxEvents: options.rateLimit?.maxEvents ?? 5,
      windowMs: options.rateLimit?.windowMs ?? 10_000,
      now: options.now,
    })
  }

  parse(input: ChatSubmissionInput, context: ParseContext): ParseResult {
    const reject = (reason: RejectionReason, message: string, ignorable: boolean, extra: Partial<Rejection> = {}): Rejection => ({
      ok: false,
      messageId: input.messageId,
      viewerId: input.viewerId,
      reason,
      message,
      ignorable,
      ...extra,
    })

    if (!this.remember(input.messageId)) {
      return reject('DUPLICATE_MESSAGE', 'This message was already processed', false)
    }

    const vote = extractVote(input.text)
    if (vote) {
      const parsedVote = this.parseVote(input, vote, context, reject)
      if (parsedVote) return parsedVote
    }

    const extracted = extractMoveText(input.text)
    if (!extracted) return reject('NOT_A_MOVE', 'Not a move', true)
    const { moveText, usedPrefix, explicit } = extracted

    const resolved = resolve(moveText, context.fen)
    if (!resolved.valid) {
      // Without a prefix, text that is not even move-shaped is just chat. With one, the viewer meant a command.
      if (resolved.reason === 'MALFORMED' || resolved.reason === 'EMPTY') {
        if (!explicit) return reject('NOT_A_MOVE', 'Not a move', true)
        return this.rateLimited(input, reject) ?? reject('MALFORMED', `"${truncate(moveText)}" is not a move`, false)
      }
      return this.rateLimited(input, reject) ?? reject(resolved.reason, resolved.message, false)
    }

    const limited = this.rateLimited(input, reject)
    if (limited) return limited

    return {
      ok: true,
      kind: 'MOVE',
      messageId: input.messageId,
      viewerId: input.viewerId,
      viewerDisplayName: input.viewerDisplayName ?? '',
      publishedAt: input.publishedAt,
      rawText: input.text,
      canonicalUci: resolved.move.uci,
      san: resolved.move.san,
      notation: resolved.move.notation,
      usedPrefix,
    }
  }

  /**
   * A message that looks like a vote. Returns the vote or a rejection, or null if it turns out not
   * to be one after all (so it can still be read as a move or as chatter).
   */
  private parseVote(
    input: ChatSubmissionInput,
    vote: ExtractedVote,
    context: ParseContext,
    reject: (r: RejectionReason, m: string, i: boolean, e?: Partial<Rejection>) => Rejection,
  ): ParsedVote | Rejection | null {
    const base = {
      ok: true as const,
      kind: 'VOTE' as const,
      messageId: input.messageId,
      viewerId: input.viewerId,
      viewerDisplayName: input.viewerDisplayName ?? '',
      publishedAt: input.publishedAt,
      rawText: input.text,
    }
    if (vote.kind === 'index') {
      if (vote.index < 1) return vote.explicit ? reject('MALFORMED', 'Candidates are numbered from 1', false) : null
      return this.rateLimited(input, reject) ?? { ...base, target: { type: 'index', index: vote.index } }
    }

    const resolved = resolve(vote.moveText, context.fen)
    if (!resolved.valid) {
      if (resolved.reason === 'MALFORMED' || resolved.reason === 'EMPTY') {
        return this.rateLimited(input, reject) ?? reject('MALFORMED', `"${truncate(vote.moveText)}" is not a move to vote for`, false)
      }
      return this.rateLimited(input, reject) ?? reject(resolved.reason, resolved.message, false)
    }
    return this.rateLimited(input, reject) ?? { ...base, target: { type: 'move', canonicalUci: resolved.move.uci, san: resolved.move.san } }
  }

  /** Clears the rate-limit history (e.g. at the start of a new round). Message ids are kept. */
  resetRateLimits(): void {
    this.limiter.reset()
  }

  private rateLimited(input: ChatSubmissionInput, reject: (r: RejectionReason, m: string, i: boolean, e?: Partial<Rejection>) => Rejection): Rejection | null {
    const verdict = this.limiter.check(input.viewerId)
    if (verdict.allowed) return null
    return reject('RATE_LIMITED', 'Too many moves too quickly; slow down', false, { retryAfterMs: verdict.retryAfterMs })
  }

  /** Returns false if the id was seen before. */
  private remember(messageId: string): boolean {
    if (this.seen.has(messageId)) return false
    this.seen.set(messageId, true)
    if (this.seen.size > this.seenCapacity) this.seen.delete(this.seen.keys().next().value as string)
    return true
  }
}

type ExtractedVote =
  | { kind: 'index'; index: number; explicit: boolean }
  | { kind: 'move'; moveText: string }

/** `vote 2`, `!vote 2`, `/v 2`, `#2`, `+2`, `!2`, or just `2`. */
const VOTE_INDEX = /^(?:((?:[!/](?:vote|v)|vote)\s*[:#]?\s*)|[#+!])?\s*(\d{1,2})$/i
/** `vote e5`, `!vote Nf3`, `/v e2e4`: a vote for the candidate that is that move. */
const VOTE_MOVE = /^(?:[!/](?:vote|v)|vote)[:\s]+(\S{1,14})$/i

/** Recognises vote commands. Returns null for anything else. */
function extractVote(text: string): ExtractedVote | null {
  if (text.length === 0 || text.length > MAX_MESSAGE_LENGTH) return null
  const cleaned = text.normalize('NFKC').replace(ZERO_WIDTH, '').trim()
  const index = VOTE_INDEX.exec(cleaned)
  if (index) return { kind: 'index', index: Number(index[2]), explicit: index[1] !== undefined }
  const move = VOTE_MOVE.exec(cleaned)
  if (move) return { kind: 'move', moveText: move[1].replace(/[.,;:]+$/, '') }
  return null
}

/** The text of the move inside a chat message, or null if the message cannot be a move. */
function extractMoveText(text: string): { moveText: string; usedPrefix: boolean; explicit: boolean } | null {
  if (text.length === 0 || text.length > MAX_MESSAGE_LENGTH) return null
  const cleaned = text.normalize('NFKC').replace(ZERO_WIDTH, '').trim()
  const explicit = EXPLICIT_PREFIX.exec(cleaned)
  const bang = explicit ? null : BANG_PREFIX.exec(cleaned)
  const prefix = explicit ?? bang
  const body = (prefix ? cleaned.slice(prefix[0].length) : cleaned).trim().replace(/[.,;:]+$/, '')

  // After an explicit prefix whatever follows is judged later, so the viewer can be told it is not a move.
  if (explicit) return { moveText: body, usedPrefix: true, explicit: true }
  if (body.length < 2 || body.length > MAX_MOVE_LENGTH || !MOVE_CHARS.test(body)) return null
  return { moveText: body, usedPrefix: bang !== null, explicit: false }
}

/**
 * Resolves the text in the position, being kind about lowercase piece letters: `nf3` means `Nf3`.
 * `b` is left alone first because `bc3` is a bishop move or a pawn capture (`bxc3`); the
 * capitalised form is tried only if the plain reading is not playable.
 */
function resolve(moveText: string, fen: string) {
  const plain = validateMove(moveText, fen)
  if (plain.valid) return plain
  const first = moveText[0]
  if (/^[nrqkb]/.test(first) && /^[nrqkb][a-h1-8x]/.test(moveText)) {
    const capitalised = validateMove(first.toUpperCase() + moveText.slice(1), fen)
    if (capitalised.valid) return capitalised
  }
  return plain
}

function truncate(text: string): string {
  return text.length > 20 ? `${text.slice(0, 20)}…` : text
}

/** How a rejection is reported to the audience, using the shared contract vocabulary. Null for chatter. */
export function toSubmissionResult(rejection: Rejection): SubmissionResult | null {
  if (rejection.ignorable) return null
  switch (rejection.reason) {
    case 'DUPLICATE_MESSAGE':
      return 'REJECTED_DUPLICATE'
    case 'RATE_LIMITED':
      return 'REJECTED_RATE_LIMITED'
    case 'ILLEGAL':
    case 'NO_PIECE':
    case 'WRONG_SIDE':
    case 'GAME_OVER':
    case 'INVALID_FEN':
      return 'REJECTED_ILLEGAL'
    default:
      return 'REJECTED_MALFORMED'
  }
}
