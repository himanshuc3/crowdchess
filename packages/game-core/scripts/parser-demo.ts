// Task 12 demo: `pnpm --filter @crowdchess/game-core demo:parser`
// Feeds a batch of sample chat messages (valid moves, garbage, duplicates, spam) to the parser.
import { applyMove } from '@crowdchess/chess'
import { ChatCommandParser, toSubmissionResult } from '../src/index.js'

const fen = applyMove('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e2e4') // Black (the audience) to move
let clock = 0
const parser = new ChatCommandParser({ rateLimit: { maxEvents: 3, windowMs: 10_000 }, now: () => clock })

const chat: [id: string, viewer: string, text: string][] = [
  ['1', 'alice', 'e5'],
  ['2', 'bob', 'Nf6'],
  ['3', 'carol', '!move c5'],
  ['4', 'dan', 'nice stream!!'],
  ['5', 'erin', 'I think e5 is best'],
  ['6', 'frank', 'check out https://spam.example/e5'],
  ['7', 'alice', 'e5'], // same viewer again (fine, a different message)
  ['1', 'alice', 'e5'], // the very same message delivered twice
  ['8', 'gina', 'e4'], // White's move, not Black's
  ['9', 'hank', 'd7d5'],
  ['10', 'ivy', '!play e8e7'], // illegal for the king
  ['11', 'jack', 'nc6'], // lowercase piece letter
  ['12', 'kim', '!m banana'],
  ['13', 'lee', '🔥🔥🔥'],
  ['14', 'alice', 'd6'],
  ['15', 'alice', 'b6'], // alice's 4th attempt inside 10 s
  ['16', 'mo', 'O-O'], // not legal yet
  ['17', 'nia', 'a6'],
]

console.log(`Position: Black to move after 1.e4\n`)
for (const [id, viewer, text] of chat) {
  const r = parser.parse({ messageId: id, viewerId: viewer, text, publishedAt: new Date() }, { fen })
  clock += 500
  const shown = JSON.stringify(text).padEnd(36)
  if (r.ok) console.log(`#${id.padEnd(2)} ${viewer.padEnd(6)} ${shown} ACCEPTED ${r.san} (${r.canonicalUci})${r.usedPrefix ? ' [prefix]' : ''}`)
  else console.log(`#${id.padEnd(2)} ${viewer.padEnd(6)} ${shown} ${r.ignorable ? 'ignored (chat)' : `${toSubmissionResult(r)} — ${r.reason}${r.retryAfterMs ? ` (retry in ${Math.ceil(r.retryAfterMs / 1000)}s)` : ''}`}`)
}
