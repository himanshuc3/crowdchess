import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

/** Colour literals: hex values and rgb()/hsl() functions. */
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g

describe('single source of truth for colour', () => {
  it('has no colour literal outside src/theme/tokens.ts', () => {
    const offenders: string[] = []
    for (const file of files(SRC)) {
      const rel = relative(SRC, file)
      if (!/\.(tsx?|css)$/.test(rel)) continue
      if (rel === join('theme', 'tokens.ts')) continue // the one place colours live
      if (/\.test\.tsx?$/.test(rel) || rel.startsWith('test') || rel.endsWith('fixtures.ts') || rel.endsWith('fakes.ts')) continue
      const text = readFileSync(file, 'utf8')
      // `#e4`-style text in prose or a regex is not a colour; only look at code outside comments and strings that are not colours.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      for (const match of code.match(COLOUR) ?? []) offenders.push(`${rel}: ${match}`)
    }
    expect(offenders, 'move these into src/theme/tokens.ts and reference the token').toEqual([])
  })
})
