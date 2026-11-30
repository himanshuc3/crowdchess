/**
 * The single source of truth for how CrowdChess looks.
 *
 * Every colour, radius, space, type size, shadow and motion value in the web app is defined here and
 * nowhere else. Two things are generated from it:
 *
 *   1. CSS custom properties (`--cc-*`), written onto `:root` by `ThemeProvider`. Stylesheets and inline
 *      styles read them (`var(--cc-border)`); TypeScript reads them through `cssVar` below.
 *   2. The Ant Design theme (`buildAntTheme`), so its components follow the same tokens.
 *
 * To re-theme the app, change values in this file. Nothing else holds a colour.
 *
 * The look is a light analytics dashboard: a cool grey ground, a white frame with large rounded
 * panels and soft shadows, and one blue accent. Tones (success, attention, warning, danger, info)
 * are the only other hues and are used for state, never decoration. No violet.
 */

/** Colours, by role. Roles are named for what they do, not what they look like. */
export const colors = {
  // Surfaces
  ground: '#e9ecf1', // behind the app frame
  canvas: '#f6f7fa', // the main area inside the frame
  surface: '#ffffff', // panels, sidebar
  sunken: '#f1f3f7', // wells, table headers, hover rows
  border: '#dfe3ea', // outlines of controls
  borderSubtle: '#eaedf2', // hairlines between regions and around panels

  // Text
  ink: '#171a21',
  inkMuted: '#5f6b7e',

  // The one accent: buttons, links, focus, selection, the "leading" move
  action: '#2f62e8',
  actionHover: '#2552c4',
  actionActive: '#1d41a0',
  actionSoft: '#e8effd', // tint behind a selected row or menu item
  onAction: '#ffffff', // text on the accent

  // The board
  boardDark: '#7f97b8',
  boardLight: '#e7ecf3',
  boardArrow: '#e8912d', // the highlighted move: warm, so it reads on both square colours

  // State tones: text colour and tinted ground for each
  neutralFg: '#4a5468',
  neutralBg: '#eceff4',
  infoFg: '#2552c4',
  infoBg: '#e8effd',
  successFg: '#17794a',
  successBg: '#e3f5ec',
  attentionFg: '#8a5a00',
  attentionBg: '#fcf1d6',
  warningFg: '#a24a0c',
  warningBg: '#fce9da',
  dangerFg: '#bf2a55',
  dangerBg: '#fce8ee',

  // Depth: panels sit on the page with a hairline and a very soft shadow
  shadowCard: '0 1px 2px rgba(16, 24, 40, 0.04), 0 1px 3px rgba(16, 24, 40, 0.05)',
  shadowFloat: '0 12px 32px rgba(16, 24, 40, 0.12)',
} as const

export type ColorToken = keyof typeof colors

/** Radii. `md` is the control radius, `lg` the panel radius, `xl` the app frame. */
export const radius = { sm: 8, md: 10, lg: 16, xl: 24 } as const

/** Spacing scale in px. Layout gaps and paddings pick from here. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 32, 7: 48 } as const

/** Type. One family for the interface, one for ids and FENs; sizes are a short scale. */
export const font = {
  family: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  mono: "ui-monospace, 'SF Mono', 'Cascadia Mono', Menlo, Consolas, monospace",
  size: { xs: 12, sm: 13, md: 14, lg: 16, xl: 20, xxl: 26, stat: 28 },
  weight: { regular: 400, medium: 500, strong: 600 },
} as const

export const motion = {
  fast: '120ms',
  base: '200ms',
  ease: 'cubic-bezier(0.2, 0, 0, 1)',
} as const

/** Layout measures that more than one component needs. */
export const layout = { topbarHeight: 72, siderWidth: 240, siderRail: 72, contentMax: 1280, boardMax: 560, frameMax: 1520 } as const

// ─── CSS variables ───

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)

/** Every token as a flat `name → value` record, e.g. `{ 'ground': '#e9ecf1', 'radius-md': '10px' }`. */
function flatten(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(colors)) out[kebab(k)] = v
  for (const [k, v] of Object.entries(radius)) out[`radius-${k}`] = `${v}px`
  for (const [k, v] of Object.entries(space)) out[`space-${k}`] = `${v}px`
  for (const [k, v] of Object.entries(font.size)) out[`text-${k}`] = `${v}px`
  for (const [k, v] of Object.entries(font.weight)) out[`weight-${k}`] = String(v)
  out['font'] = font.family
  out['font-mono'] = font.mono
  for (const [k, v] of Object.entries(motion)) out[`motion-${k}`] = v
  out['topbar-height'] = `${layout.topbarHeight}px`
  out['sider-width'] = `${layout.siderWidth}px`
  out['sider-rail'] = `${layout.siderRail}px`
  out['content-max'] = `${layout.contentMax}px`
  out['board-max'] = `${layout.boardMax}px`
  out['frame-max'] = `${layout.frameMax}px`
  return out
}

/** The `:root` rule: all tokens as `--cc-*` properties. */
export function cssVariables(): string {
  const body = Object.entries(flatten())
    .map(([k, v]) => `  --cc-${k}: ${v};`)
    .join('\n')
  return `:root {\n  color-scheme: light;\n${body}\n}`
}

type CssVarKey = ColorToken | 'radiusSm' | 'radiusMd' | 'radiusLg' | 'radiusXl' | 'font' | 'fontMono'

/**
 * Typed `var(--cc-…)` references, for inline styles and component props written in TypeScript:
 * `style={{ borderColor: cssVar.border }}`.
 */
export const cssVar = new Proxy({} as Record<CssVarKey, string>, {
  get: (_target, key: string) => `var(--cc-${kebab(key)})`,
})
