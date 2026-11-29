/**
 * The single source of truth for how CrowdChess looks.
 *
 * Every colour, radius, space, type size and motion value in the web app is defined here and nowhere
 * else. Two things are generated from it:
 *
 *   1. CSS custom properties (`--cc-*`), written onto `:root` by `ThemeProvider`. Stylesheets and inline
 *      styles read them (`var(--cc-border)`); TypeScript reads them through `cssVar` below.
 *   2. The Ant Design theme (`buildAntTheme`), so its components follow the same tokens.
 *
 * To re-theme the app, change values in this file (or add a mode). Nothing else holds a colour.
 *
 * The identity comes from the board: deep green dark squares on warm paper, one accent. Tones
 * (success, attention, warning, danger, info) are the only other hues and are used for state, never
 * decoration. No violet.
 */

export type ThemeMode = 'light' | 'dark'

/** Colours, by role. Roles are named for what they do, not what they look like. */
const light = {
  // Surfaces
  ground: '#f4f1ea', // the page
  surface: '#ffffff', // cards, header, sidebar
  sunken: '#ece8dd', // wells and table headers inside a surface
  border: '#dcd7cb', // outlines of controls
  borderSubtle: '#e8e4d9', // hairlines between regions

  // Text
  ink: '#1c2420',
  inkMuted: '#5d6a63',

  // The one accent: buttons, links, focus, selection, the "leading" move
  action: '#2f6f4f',
  actionHover: '#265c41',
  actionActive: '#1e4a34',
  actionSoft: '#e6efe9', // tint behind a selected row or menu item
  onAction: '#ffffff', // text on the accent

  // Floating layers (popovers, dropdowns): the only shadow in the app
  shadowFloat: '0 6px 20px rgba(28, 36, 32, 0.08)',

  // The board (a physical object, so the same in every mode)
  boardDark: '#2f6f4f',
  boardLight: '#ebe6d6',

  // State tones: text colour and tinted ground for each
  neutralFg: '#4b5750',
  neutralBg: '#ece8dd',
  infoFg: '#1f5f7a',
  infoBg: '#e3eff4',
  successFg: '#2a6647',
  successBg: '#e6efe9',
  attentionFg: '#80560f',
  attentionBg: '#f6ecd3',
  warningFg: '#99470f',
  warningBg: '#f9e5d3',
  dangerFg: '#a53a32',
  dangerBg: '#f7e2df',
} as const

export type ColorToken = keyof typeof light

const dark: Record<ColorToken, string> = {
  ground: '#111613',
  surface: '#18201b',
  sunken: '#0e130f',
  border: '#2f3b34',
  borderSubtle: '#252f29',

  ink: '#e8ece9',
  inkMuted: '#9aa9a0',

  action: '#62b18b',
  actionHover: '#7cc2a0',
  actionActive: '#4f9a75',
  actionSoft: '#1d2e25',
  onAction: '#0b1510',

  shadowFloat: '0 8px 24px rgba(0, 0, 0, 0.45)',

  boardDark: light.boardDark,
  boardLight: light.boardLight,

  neutralFg: '#b4c0b9',
  neutralBg: '#222c26',
  infoFg: '#7ec0db',
  infoBg: '#14272f',
  successFg: '#7ccaa0',
  successBg: '#16291f',
  attentionFg: '#e3bb68',
  attentionBg: '#2e2512',
  warningFg: '#eb9a63',
  warningBg: '#31200f',
  dangerFg: '#ee8d85',
  dangerBg: '#321a17',
}

export const colors: Record<ThemeMode, Record<ColorToken, string>> = { light, dark }

/** Radii. `md` is the control radius, `lg` the card radius. */
export const radius = { sm: 6, md: 8, lg: 12 } as const

/** Spacing scale in px. Layout gaps and paddings pick from here. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 32, 7: 48 } as const

/** Type. One family for the interface, one for ids and FENs; sizes are a short scale. */
export const font = {
  family: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  mono: "ui-monospace, 'SF Mono', 'Cascadia Mono', Menlo, Consolas, monospace",
  size: { xs: 13, sm: 14, md: 15, lg: 18, xl: 22, xxl: 28 },
  weight: { regular: 400, medium: 500, strong: 600 },
} as const

export const motion = {
  fast: '120ms',
  base: '200ms',
  ease: 'cubic-bezier(0.2, 0, 0, 1)',
} as const

/** Layout measures that more than one component needs. */
export const layout = { headerHeight: 56, siderWidth: 220, contentMax: 1280, boardMax: 560 } as const

// ─── CSS variables ───

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)

/** Every token as a flat `name → value` record, e.g. `{ 'ground': '#f4f1ea', 'radius-md': '8px' }`. */
function flatten(mode: ThemeMode): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(colors[mode])) out[kebab(k)] = v
  for (const [k, v] of Object.entries(radius)) out[`radius-${k}`] = `${v}px`
  for (const [k, v] of Object.entries(space)) out[`space-${k}`] = `${v}px`
  for (const [k, v] of Object.entries(font.size)) out[`text-${k}`] = `${v}px`
  for (const [k, v] of Object.entries(font.weight)) out[`weight-${k}`] = String(v)
  out['font'] = font.family
  out['font-mono'] = font.mono
  for (const [k, v] of Object.entries(motion)) out[`motion-${k}`] = v
  out['header-height'] = `${layout.headerHeight}px`
  out['content-max'] = `${layout.contentMax}px`
  out['board-max'] = `${layout.boardMax}px`
  return out
}

/** The `:root` rule for a mode: all tokens as `--cc-*` properties. */
export function cssVariables(mode: ThemeMode): string {
  const body = Object.entries(flatten(mode))
    .map(([k, v]) => `  --cc-${k}: ${v};`)
    .join('\n')
  return `:root {\n  color-scheme: ${mode};\n${body}\n}`
}

type CssVarKey = ColorToken | 'radiusSm' | 'radiusMd' | 'radiusLg' | 'font' | 'fontMono'

/**
 * Typed `var(--cc-…)` references, for inline styles and component props written in TypeScript:
 * `style={{ borderColor: cssVar.border }}`. They resolve in the browser, so they follow the active mode.
 */
export const cssVar = new Proxy({} as Record<CssVarKey, string>, {
  get: (_target, key: string) => `var(--cc-${kebab(key)})`,
})
