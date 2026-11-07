// Task 22 demo: `pnpm --filter @crowdchess/modes demo`
// One set of proposals, picked from 10,000 times under each rule, to show what "uniform" and
// "weighted (capped)" mean in practice and that spam cannot take over.
import { CHAOS_WEIGHT_CAP, chaosOdds, createChaosStrategy, describeSelectionRule, type StrategyCandidate } from '../src/index.js'

const proposals: [san: string, uci: string, viewers: number][] = [
  ['e5', 'e7e5', 40], // a crowd (or a spammer with many accounts)
  ['Nf6', 'g8f6', 3],
  ['c5', 'c7c5', 1],
]
const candidates: StrategyCandidate[] = proposals.map(([san, canonicalUci, submissionCount], i) => ({ candidateId: `c${i}`, san, canonicalUci, submissionCount }))
const ROUNDS = 10_000

console.log('Proposals this round:', proposals.map(([s, , v]) => `${s} (${v} viewer${v === 1 ? '' : 's'})`).join(', '), '\n')
for (const weighting of ['UNIFORM', 'WEIGHTED'] as const) {
  const rule = describeSelectionRule('CHAOS', { chaosWeighting: weighting, tieBreak: 'RANDOM' })
  console.log(`${rule.label.toUpperCase()}: ${rule.detail}`)
  const odds = chaosOdds(candidates, weighting)
  const strategy = createChaosStrategy({ weighting })
  const picked = new Map<string, number>()
  for (let i = 0; i < ROUNDS; i++) {
    const r = strategy.select({ roundId: 'r', fen: '', ply: 1, candidates })
    if (r.selected) picked.set(r.canonicalUci, (picked.get(r.canonicalUci) ?? 0) + 1)
  }
  for (const [i, [san, uci]] of proposals.entries()) {
    const share = ((picked.get(uci) ?? 0) / ROUNDS) * 100
    console.log(`  ${san.padEnd(4)} promised ${(odds[i] * 100).toFixed(1).padStart(5)}%   picked ${share.toFixed(1).padStart(5)}%  ${'#'.repeat(Math.round(share / 2))}`)
  }
  console.log()
}
console.log(`With the cap at ${CHAOS_WEIGHT_CAP}, the 40-viewer crowd is only ${CHAOS_WEIGHT_CAP}x as likely as the lone viewer, not 40x.`)
const one = createChaosStrategy({ weighting: 'WEIGHTED', random: () => 0.5 }).select({ roundId: 'r', fen: '', ply: 1, candidates })
if (one.selected) console.log(`\nA single pick records its reasoning: "${one.reason}"`)
