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

/**
 * Where colour values may be written: the theme of the new screens, the theme of the screens still on
 * Ant Design (until they move), and Google's logo, which has to keep its own colours.
 */
const ALLOWED = [join('styles', 'neo.css'), join('theme', 'tokens.ts'), join('home', 'GoogleIcon.tsx')]

describe('single source of truth for colour', () => {
  it('has no colour literal outside the theme files', () => {
    const offenders: string[] = []
    for (const file of files(SRC)) {
      const rel = relative(SRC, file)
      if (!/\.(tsx?|css)$/.test(rel)) continue
      if (ALLOWED.includes(rel)) continue
      if (/\.test\.tsx?$/.test(rel) || rel.startsWith('test') || rel.endsWith('fixtures.ts') || rel.endsWith('fakes.ts')) continue
      const text = readFileSync(file, 'utf8')
      // `#e4`-style text in prose or a regex is not a colour; only look at code outside comments and strings that are not colours.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      for (const match of code.match(COLOUR) ?? []) offenders.push(`${rel}: ${match}`)
    }
    expect(offenders, 'move these into src/styles/neo.css (or src/theme/tokens.ts for Ant Design screens) and reference the token').toEqual([])
  })

  it('has no dark mode: nothing follows prefers-color-scheme or switches Ant Design to its dark algorithm', () => {
    const offenders: string[] = []
    for (const file of files(SRC)) {
      const rel = relative(SRC, file)
      if (!/\.(tsx?|css)$/.test(rel) || /\.test\.tsx?$/.test(rel)) continue
      const text = readFileSync(file, 'utf8')
      for (const hook of ['prefers-color-scheme: dark', 'darkAlgorithm', 'data-theme']) if (text.includes(hook)) offenders.push(`${rel}: ${hook}`)
    }
    expect(offenders).toEqual([])
  })
})
