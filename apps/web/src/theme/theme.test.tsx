import { render, screen } from '@testing-library/react'
import { Button, ConfigProvider, theme } from 'antd'
import { describe, expect, it } from 'vitest'
import { appTheme } from './theme'
import { ThemeProvider } from './ThemeProvider'
import { colors, cssVar, cssVariables, type ColorToken } from './tokens'

function Probe() {
  const { token } = theme.useToken()
  return <output data-testid="token" data-primary={token.colorPrimary} data-bg={token.colorBgLayout} data-radius={token.borderRadius} />
}

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
/** Hue in degrees (0 to 360) of a #rrggbb colour. */
const hue = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  if (d === 0) return 0
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (h * 60 + 360) % 360
}
const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v)

describe('design tokens', () => {
  it('are written as --cc-* custom properties, one per role', () => {
    const css = cssVariables()
    for (const [key, value] of Object.entries(colors)) {
      const name = key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
      expect(css).toContain(`--cc-${name}: ${value};`)
    }
    expect(css).toContain('--cc-radius-md: 10px;')
    expect(css).toContain('color-scheme: light;')
  })

  it('are reachable from TypeScript as var() references', () => {
    expect(cssVar.border).toBe('var(--cc-border)')
    expect(cssVar.actionSoft).toBe('var(--cc-action-soft)')
    expect(cssVar.radiusMd).toBe('var(--cc-radius-md)')
  })

  it('keep violet out of the palette (hues 270 to 330 degrees)', () => {
    for (const [name, value] of Object.entries(colors)) {
      if (!isHex(value)) continue
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16))
      if (Math.max(r, g, b) - Math.min(r, g, b) < 12) continue // a grey has no hue
      expect(hue(value) >= 270 && hue(value) <= 330, `${name} is violet`).toBe(false)
    }
  })

  it('keep text readable (WCAG AA, 4.5:1)', () => {
    const c = colors
    for (const ground of [c.canvas, c.surface]) {
      expect(ratio(c.ink, ground)).toBeGreaterThan(4.5)
      expect(ratio(c.inkMuted, ground)).toBeGreaterThan(4.5)
    }
    expect(ratio(c.onAction, c.action)).toBeGreaterThan(4.5) // text on a primary button
    expect(ratio(c.action, c.surface)).toBeGreaterThan(4.5) // links and the active menu item on a panel
    expect(ratio(c.action, c.actionSoft)).toBeGreaterThan(4.5) // the active menu item on its tint
    for (const tone of ['neutral', 'info', 'success', 'attention', 'warning', 'danger'] as const) {
      expect(ratio(c[`${tone}Fg` as ColorToken], c[`${tone}Bg` as ColorToken]), `${tone} pill`).toBeGreaterThan(4.5)
    }
  })
})

describe('Ant Design theme', () => {
  it('is generated from the tokens, not written separately', () => {
    const resolved = theme.getDesignToken(appTheme)
    expect(resolved.colorPrimary).toBe(colors.action)
    expect(resolved.colorBgLayout).toBe(colors.canvas)
    expect(resolved.colorText.toLowerCase()).toBe(colors.ink)
    expect(resolved.borderRadius).toBe(10)
    expect(resolved.borderRadiusLG).toBe(16)
  })

  it('replaces Ant Design’s default tokens inside the provider', () => {
    render(
      <ConfigProvider theme={appTheme}>
        <Probe />
      </ConfigProvider>,
    )
    const probe = screen.getByTestId('token')
    expect(probe.dataset.primary).toBe(colors.action)
    expect(probe.dataset.bg).toBe(colors.canvas)
    expect(probe.dataset.radius).toBe('10')
  })

  it('differs from the default theme (so the override is real)', () => {
    render(<Probe />)
    expect(screen.getByTestId('token').dataset.primary).not.toBe(colors.action)
  })

  it('reaches rendered components: a primary button is drawn in the accent colour', () => {
    render(
      <ConfigProvider theme={appTheme}>
        <Button type="primary">Start</Button>
      </ConfigProvider>,
    )
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent ?? '').join('\n')
    expect(css.toLowerCase()).toContain(colors.action)
    expect(appTheme.components?.Button?.primaryShadow).toBe('none')
    expect(appTheme.components?.Layout?.siderBg).toBe(colors.surface)
  })
})

describe('ThemeProvider', () => {
  it('writes the tokens onto the page and themes Ant Design with them', () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    expect(document.querySelector('style[data-cc-tokens]')!.textContent).toContain(`--cc-ground: ${colors.ground};`)
    expect(screen.getByTestId('token').dataset.bg).toBe(colors.canvas)
  })
})
