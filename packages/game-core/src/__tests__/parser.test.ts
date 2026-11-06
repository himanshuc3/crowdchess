import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import { applyMove, getLegalMoves } from '@crowdchess/chess'
import { SubmissionResultSchema } from '@crowdchess/contracts'
import { ChatCommandParser, SlidingWindowRateLimiter, toSubmissionResult, type ParsedSubmission, type ParsedVote, type ParseResult, type Rejection } from '../index.js'

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const AFTER_E4 = applyMove(START, 'e2e4') // black to move
const OPEN = { rateLimit: { maxEvents: 1000, windowMs: 1000 } } // effectively no limit

let counter = 0
const msg = (text: string, viewerId = 'viewer1') => ({
  messageId: `m${++counter}`,
  viewerId,
  viewerDisplayName: 'Viewer',
  text,
  publishedAt: new Date(),
})

function parse(text: string, fen = START, parser = new ChatCommandParser(OPEN), viewerId = 'viewer1'): ParseResult {
  return parser.parse(msg(text, viewerId), { fen })
}
const accepted = (r: ParseResult): ParsedSubmission => {
  if (!r.ok) throw new Error(`rejected: ${r.reason} ${r.message}`)
  if (r.kind !== 'MOVE') throw new Error(`parsed as a ${r.kind}, not a move`)
  return r
}
const voted = (r: ParseResult): ParsedVote => {
  if (!r.ok) throw new Error(`rejected: ${r.reason} ${r.message}`)
  if (r.kind !== 'VOTE') throw new Error(`parsed as a ${r.kind}, not a vote`)
  return r
}
const rejected = (r: ParseResult): Rejection => (r.ok ? (() => { throw new Error(`accepted as ${r.kind}`) })() : r)

describe('accepted formats', () => {
  it.each([
    ['e4', 'e2e4', 'e4', 'san'],
    ['Nf3', 'g1f3', 'Nf3', 'san'],
    ['e2e4', 'e2e4', 'e4', 'uci'],
    ['E2E4', 'e2e4', 'e4', 'uci'],
    ['g1f3', 'g1f3', 'Nf3', 'uci'],
    ['d4!', 'd2d4', 'd4', 'san'],
    ['Nf3.', 'g1f3', 'Nf3', 'san'],
    ['  e4  ', 'e2e4', 'e4', 'san'],
  ])('%j → %s', (text, uci, san, notation) => {
    expect(accepted(parse(text))).toMatchObject({ canonicalUci: uci, san, notation, usedPrefix: false })
  })

  it.each(['!move e4', '!MOVE e4', '/move e4', '!m e4', '/m e4', '!play e4', 'move e4', 'move: e4', 'play e4', '!e4', '! e4'])(
    'prefix %j',
    (text) => {
      expect(accepted(parse(text))).toMatchObject({ canonicalUci: 'e2e4', usedPrefix: true })
    },
  )

  it('keeps the original text, author, and message id', () => {
    const m = msg('  !move e4 ', 'UCabc')
    const result = accepted(new ChatCommandParser(OPEN).parse(m, { fen: START }))
    expect(result).toMatchObject({ rawText: '  !move e4 ', viewerId: 'UCabc', viewerDisplayName: 'Viewer', messageId: m.messageId })
    expect(result.publishedAt).toBe(m.publishedAt)
  })

  it('handles castling, promotion and captures', () => {
    const castle = applyMove(applyMove(applyMove(applyMove(applyMove(START, 'g1f3'), 'g8f6'), 'g2g3'), 'g7g6'), 'f1g2')
    expect(accepted(parse('O-O', applyMove(castle, 'f8g7'))).canonicalUci).toBe('e1g1')
    expect(accepted(parse('0-0', applyMove(castle, 'f8g7'))).canonicalUci).toBe('e1g1')
    const promo = '8/P6k/8/8/8/8/8/K7 w - - 0 1'
    expect(accepted(parse('a8=Q', promo)).canonicalUci).toBe('a7a8q')
    expect(accepted(parse('a7a8n', promo)).canonicalUci).toBe('a7a8n')
    const capture = applyMove(applyMove(applyMove(START, 'e2e4'), 'd7d5'), 'e4d5')
    expect(accepted(parse('Qxd5', capture)).canonicalUci).toBe('d8d5')
  })

  it('is kind about lowercase piece letters', () => {
    expect(accepted(parse('nf3')).canonicalUci).toBe('g1f3')
    expect(accepted(parse('!move nf3')).canonicalUci).toBe('g1f3')
    expect(accepted(parse('nf6', AFTER_E4)).canonicalUci).toBe('g8f6')
  })

  it('reads a lowercase b as a pawn move first and as a bishop only if that is the sensible reading', () => {
    expect(accepted(parse('b4')).canonicalUci).toBe('b2b4') // pawn
    const afterE4E5 = applyMove(AFTER_E4, 'e7e5')
    expect(accepted(parse('bc4', afterE4E5)).canonicalUci).toBe('f1c4') // no pawn can go to c4, so: bishop
  })

  it('treats full-width and zero-width tricks as plain text', () => {
    expect(accepted(parse('ｅ４')).canonicalUci).toBe('e2e4') // full-width, normalised
    expect(accepted(parse('e​4')).canonicalUci).toBe('e2e4')
  })
})

describe('chatter is ignored, not answered', () => {
  it.each([
    '',
    '   ',
    'lol',
    'nice move!',
    'gg',
    'hello everyone',
    'I think e4 is best',
    'e4 e5 Nf3',
    'check out https://example.com/e4',
    '😀',
    '🔥🔥🔥',
    'a'.repeat(5000),
    '!!!',
    '!clip',
    '!discord',
    '! lol',
    'e',
    '?',
    'ÿ',
    'what about Nf3?',
  ])('%j', (text) => {
    const r = rejected(parse(text))
    expect(r).toMatchObject({ reason: 'NOT_A_MOVE', ignorable: true })
    expect(toSubmissionResult(r)).toBeNull()
  })
})

describe('real attempts that fail get a reason', () => {
  it.each([
    ['e5', START, 'WRONG_SIDE'], // that is a Black pawn move; White to play
    ['Nf6', START, 'WRONG_SIDE'],
    ['e7e5', START, 'WRONG_SIDE'],
    ['e3e4', START, 'NO_PIECE'], // nothing on e3
    ['e2e5', START, 'ILLEGAL'], // a pawn cannot jump three squares
    ['Nd2', applyMove(START, 'b1c3'), 'ILLEGAL'],
  ])('%j → %s', (text, fen, reason) => {
    const r = rejected(parse(text, fen))
    expect(r.ignorable).toBe(false)
        expect(r.reason).toBe(reason)
  })

  it('rejects an ambiguous move and a promotion that does not say what to promote to', () => {
    const twoKnights = '4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1'
    expect(rejected(parse('Nd2', twoKnights)).reason).toBe('AMBIGUOUS')
    expect(accepted(parse('Nbd2', twoKnights)).canonicalUci).toBe('b1d2')
    expect(rejected(parse('a7a8', '8/P6k/8/8/8/8/8/K7 w - - 0 1')).reason).toBe('PROMOTION_REQUIRED')
  })

  it('reports a finished game', () => {
    const mate = applyMove(applyMove(applyMove(applyMove(START, 'f2f3'), 'e7e5'), 'g2g4'), 'd8h4')
    expect(rejected(parse('e4', mate)).reason).toBe('GAME_OVER')
  })

  it('a prefixed non-move is an attempt: it gets feedback', () => {
    const r = rejected(parse('!move banana'))
    expect(r).toMatchObject({ reason: 'MALFORMED', ignorable: false })
    expect(r.message).toContain('banana')
    expect(rejected(parse('!move')).ignorable).toBe(false)
    expect(rejected(parse('/play nonsense')).ignorable).toBe(false)
    expect(rejected(parse('!move ' + 'x'.repeat(50))).message.length).toBeLessThan(80)
  })

  it('maps every reason onto the shared SubmissionResult vocabulary', () => {
    const results = [
      parse('e2e5'), // ILLEGAL
      parse('!move banana'), // MALFORMED
      parse('Nd2', '4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1'), // AMBIGUOUS
    ].map((r) => toSubmissionResult(rejected(r)))
    expect(results).toEqual(['REJECTED_ILLEGAL', 'REJECTED_MALFORMED', 'REJECTED_MALFORMED'])
    for (const r of results) SubmissionResultSchema.parse(r)
  })
})

describe('votes', () => {
  it.each([
    ['vote 2', 2],
    ['!vote 2', 2],
    ['/vote 2', 2],
    ['!v 3', 3],
    ['/v 1', 1],
    ['vote: 4', 4],
    ['vote #2', 2],
    ['#2', 2],
    ['+3', 3],
    ['!2', 2],
    ['2', 2],
    ['  12 ', 12],
    ['VOTE 2', 2],
    ['２', 2],
  ])('%j votes for candidate %i', (text, index) => {
    expect(voted(parse(text, AFTER_E4)).target).toEqual({ type: 'index', index })
  })

  it.each([
    ['vote e5', 'e7e5', 'e5'],
    ['!vote Nf6', 'g8f6', 'Nf6'],
    ['/v c7c5', 'c7c5', 'c5'],
    ['!vote nf6', 'g8f6', 'Nf6'],
    ['vote: d5.', 'd7d5', 'd5'],
  ])('%j votes for the move %s', (text, uci, san) => {
    expect(voted(parse(text, AFTER_E4)).target).toEqual({ type: 'move', canonicalUci: uci, san })
  })

  it('a vote carries the viewer, the message and the original text', () => {
    const m = msg('!vote 2', 'UCvoter')
    const v = voted(new ChatCommandParser(OPEN).parse(m, { fen: AFTER_E4 }))
    expect(v).toMatchObject({ viewerId: 'UCvoter', messageId: m.messageId, rawText: '!vote 2', viewerDisplayName: 'Viewer' })
  })

  it('moves are still moves (e4, e2e4 are not votes) and a bare number is a vote, not a move', () => {
    expect(accepted(parse('e4')).canonicalUci).toBe('e2e4')
    expect(accepted(parse('e2e4')).notation).toBe('uci')
    expect(voted(parse('2')).target).toEqual({ type: 'index', index: 2 })
  })

  it('voting for a move that is not legal, or for something that is not a move, gets a reason', () => {
    expect(rejected(parse('!vote a2a3', AFTER_E4))).toMatchObject({ reason: 'WRONG_SIDE', ignorable: false })
    expect(rejected(parse('!vote banana', AFTER_E4))).toMatchObject({ reason: 'MALFORMED', ignorable: false })
    expect(rejected(parse('!vote 0', AFTER_E4))).toMatchObject({ reason: 'MALFORMED', ignorable: false })
  })

  it('a bare 0 or lone punctuation is chatter, and "vote" in a sentence is chatter', () => {
    for (const text of ['0', '00', 'I vote 2 for sure', 'vote for me', 'votes: 2 to 1', '!vote', 'vote']) {
      expect(rejected(parse(text, AFTER_E4)).ignorable, text).toBe(true)
    }
  })

  it('votes are idempotent by message id and count against the viewer’s rate limit', () => {
    let now = 0
    const parser = new ChatCommandParser({ rateLimit: { maxEvents: 2, windowMs: 10_000 }, now: () => now })
    const m = { ...msg('2'), messageId: 'v1' }
    expect(parser.parse(m, { fen: AFTER_E4 }).ok).toBe(true)
    expect(rejected(parser.parse(m, { fen: AFTER_E4 })).reason).toBe('DUPLICATE_MESSAGE')
    expect(parser.parse(msg('3'), { fen: AFTER_E4 }).ok).toBe(true)
    expect(rejected(parser.parse(msg('1'), { fen: AFTER_E4 })).reason).toBe('RATE_LIMITED')
  })
})

describe('idempotency by message id', () => {
  it('rejects a second delivery of the same message id, whatever it contains', () => {
    const parser = new ChatCommandParser(OPEN)
    const first = { ...msg('e4'), messageId: 'same' }
    expect(parser.parse(first, { fen: START }).ok).toBe(true)
    const again = rejected(parser.parse(first, { fen: START }))
    expect(again).toMatchObject({ reason: 'DUPLICATE_MESSAGE', ignorable: false })
    expect(toSubmissionResult(again)).toBe('REJECTED_DUPLICATE')
    expect(rejected(parser.parse({ ...first, text: 'd4' }, { fen: START })).reason).toBe('DUPLICATE_MESSAGE')
  })

  it('chatter also consumes its id, so a replay of old chat cannot become a move later', () => {
    const parser = new ChatCommandParser(OPEN)
    const m = { ...msg('hmm'), messageId: 'chat1' }
    expect(rejected(parser.parse(m, { fen: START })).reason).toBe('NOT_A_MOVE')
    expect(rejected(parser.parse(m, { fen: START })).reason).toBe('DUPLICATE_MESSAGE')
  })

  it('forgets the oldest ids beyond its capacity', () => {
    const parser = new ChatCommandParser({ ...OPEN, seenCapacity: 2 })
    const a = { ...msg('x'), messageId: 'a' }
    parser.parse(a, { fen: START })
    parser.parse({ ...msg('x'), messageId: 'b' }, { fen: START })
    parser.parse({ ...msg('x'), messageId: 'c' }, { fen: START })
    expect(rejected(parser.parse(a, { fen: START })).reason).toBe('NOT_A_MOVE') // forgotten, so processed again
  })
})

describe('per-viewer rate limiting', () => {
  function limited() {
    let now = 1_000_000
    const parser = new ChatCommandParser({ rateLimit: { maxEvents: 3, windowMs: 10_000 }, now: () => now })
    return { parser, advance: (ms: number) => (now += ms) }
  }

  it('allows a burst up to the limit, then rejects with a retry hint', () => {
    const { parser, advance } = limited()
    for (const t of ['e4', 'd4', 'c4']) expect(parser.parse(msg(t), { fen: START }).ok).toBe(true)
    advance(2000)
    const r = rejected(parser.parse(msg('b4'), { fen: START }))
    expect(r).toMatchObject({ reason: 'RATE_LIMITED', ignorable: false })
    expect(r.retryAfterMs).toBe(8000)
    expect(toSubmissionResult(r)).toBe('REJECTED_RATE_LIMITED')
  })

  it('lets the viewer back in once the window passes, and rejected attempts are not counted', () => {
    const { parser, advance } = limited()
    for (const t of ['e4', 'd4', 'c4']) parser.parse(msg(t), { fen: START })
    for (let i = 0; i < 20; i++) expect(rejected(parser.parse(msg('b4'), { fen: START })).reason).toBe('RATE_LIMITED')
    advance(10_001)
    expect(parser.parse(msg('b4'), { fen: START }).ok).toBe(true)
  })

  it('limits viewers independently', () => {
    const { parser } = limited()
    for (const t of ['e4', 'd4', 'c4']) parser.parse(msg(t, 'spammer'), { fen: START })
    expect(rejected(parser.parse(msg('b4', 'spammer'), { fen: START })).reason).toBe('RATE_LIMITED')
    expect(parser.parse(msg('b4', 'other'), { fen: START }).ok).toBe(true)
  })

  it('counts failed attempts too, so spamming illegal moves is limited', () => {
    const { parser } = limited()
    for (let i = 0; i < 3; i++) expect(rejected(parser.parse(msg('e2e5'), { fen: START })).reason).toBe('ILLEGAL')
    expect(rejected(parser.parse(msg('e4'), { fen: START })).reason).toBe('RATE_LIMITED')
  })

  it('does not count chatter, even a lot of it', () => {
    const { parser } = limited()
    for (let i = 0; i < 50; i++) parser.parse(msg('lol'), { fen: START })
    expect(parser.parse(msg('e4'), { fen: START }).ok).toBe(true)
  })

  it('resetRateLimits clears the allowance', () => {
    const { parser } = limited()
    for (const t of ['e4', 'd4', 'c4']) parser.parse(msg(t), { fen: START })
    parser.resetRateLimits()
    expect(parser.parse(msg('b4'), { fen: START }).ok).toBe(true)
  })
})

describe('SlidingWindowRateLimiter', () => {
  it('sweeps idle keys so memory stays bounded', () => {
    let now = 0
    const limiter = new SlidingWindowRateLimiter({ maxEvents: 1, windowMs: 100, maxKeys: 50, now: () => now })
    for (let i = 0; i < 50; i++) limiter.check(`old${i}`)
    now = 1000
    for (let i = 0; i < 10; i++) limiter.check(`new${i}`)
    expect(limiter.trackedKeys).toBeLessThanOrEqual(61)
    limiter.check('trigger-sweep-1')
    expect(limiter.trackedKeys).toBeLessThan(50)
  })

  it('rejects nonsense configuration', () => {
    expect(() => new SlidingWindowRateLimiter({ maxEvents: 0, windowMs: 1000 })).toThrow()
  })
})

describe('properties', () => {
  const noLimit = () => new ChatCommandParser(OPEN)

  it('never throws, whatever the text', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), fc.constantFrom(START, AFTER_E4), (text, fen) => {
        expect(() => noLimit().parse(msg(text), { fen })).not.toThrow()
      }),
      { numRuns: 500 },
    )
  })

  it('random text with no chess characters is always ignored chatter', () => {
    // No letters a-h/n/r/q/k/b/o/x, digits 1-8 or move punctuation can appear, so nothing can look like a move.
    const nonChess = fc.stringMatching(/^[ijlmpstuvwyzIJLMPSTUVWYZ ,'"@#$%&*()_]{0,60}$/)
    fc.assert(
      fc.property(nonChess, (text) => {
        const r = noLimit().parse(msg(text), { fen: START })
        expect(r.ok).toBe(false)
        if (!r.ok) expect(r.ignorable).toBe(true)
      }),
      { numRuns: 500 },
    )
  })

  it('random multi-word sentences without a prefix are always rejected', () => {
    const word = fc.stringMatching(/^[a-hNBRQKO1-8x]{1,6}$/)
    fc.assert(
      fc.property(fc.array(word, { minLength: 2, maxLength: 6 }), (words) => {
        expect(noLimit().parse(msg(words.join(' ')), { fen: START }).ok).toBe(false)
      }),
      { numRuns: 500 },
    )
  })

  it('anything accepted is a legal move in the position, and its SAN/UCI agree', () => {
    const attempt = fc.oneof(
      fc.constantFrom(...getLegalMoves(START), ...getLegalMoves(AFTER_E4)),
      fc.stringMatching(/^[a-hNBRQKO1-8x=+#-]{1,8}$/),
    )
    fc.assert(
      fc.property(attempt, fc.constantFrom(START, AFTER_E4), (text, fen) => {
        const r = noLimit().parse(msg(text), { fen })
        if (r.ok && r.kind === 'MOVE') {
          expect(getLegalMoves(fen)).toContain(r.canonicalUci)
          // re-parsing the SAN gives the same move
          const again = noLimit().parse(msg(r.san), { fen })
          expect(again.ok && again.kind === 'MOVE' && again.canonicalUci).toBe(r.canonicalUci)
        }
      }),
      { numRuns: 1000 },
    )
  })

  it('every legal move, written as UCI, is accepted as exactly that move', () => {
    for (const fen of [START, AFTER_E4]) {
      for (const uci of getLegalMoves(fen)) {
        expect(accepted(parse(uci, fen)).canonicalUci).toBe(uci)
        expect(accepted(parse(`!move ${uci}`, fen)).canonicalUci).toBe(uci)
      }
    }
  })
})
