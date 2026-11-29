import { render, screen } from '@testing-library/react'
import { Button, ConfigProvider, theme } from 'antd'
import { describe, expect, it } from 'vitest'
import { appTheme, buildAntTheme } from './theme'
import { ThemeProvider } from './ThemeProvider'
import { colors, cssVar, cssVariables, type ColorToken, type ThemeMode } from './tokens'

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

describe('design tokens', () => {
  it('define the same roles in every mode', () => {
    expect(Object.keys(colors.dark).sort()).toEqual(Object.keys(colors.light).sort())
  })

  it('are written as --cc-* custom properties, one per role', () => {
    const css = cssVariables('light')
    for (const key of Object.keys(colors.light)) {
      const name = key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
      expect(css).toContain(`--cc-${name}: ${colors.light[key as ColorToken]};`)
    }
    expect(css).toContain('--cc-radius-md: 8px;')
    expect(css).toContain('color-scheme: light;')
    expect(cssVariables('dark')).toContain('color-scheme: dark;')
  })

  it('are reachable from TypeScript as var() references', () => {
    expect(cssVar.border).toBe('var(--cc-border)')
    expect(cssVar.actionSoft).toBe('var(--cc-action-soft)')
    expect(cssVar.radiusMd).toBe('var(--cc-radius-md)')
  })

  it('keep violet out of the palette (hues 270 to 330 degrees), in every mode', () => {
    for (const mode of ['light', 'dark'] as ThemeMode[]) {
      for (const [name, value] of Object.entries(colors[mode])) {
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16))
        const grey = Math.max(r, g, b) - Math.min(r, g, b) < 12
        if (grey) continue
        expect(hue(value) >= 270 && hue(value) <= 330, `${mode}.${name} is violet`).toBe(false)
      }
    }
  })

  it.each(['light', 'dark'] as ThemeMode[])('keep text readable in %s mode (WCAG AA, 4.5:1)', (mode) => {
    const c = colors[mode]
    expect(ratio(c.ink, c.ground)).toBeGreaterThan(4.5)
    expect(ratio(c.ink, c.surface)).toBeGreaterThan(4.5)
    expect(ratio(c.inkMuted, c.ground)).toBeGreaterThan(4.5)
    expect(ratio(c.inkMuted, c.surface)).toBeGreaterThan(4.5)
    expect(ratio(c.onAction, c.action)).toBeGreaterThan(4.5) // text on a primary button
    expect(ratio(c.action, c.surface)).toBeGreaterThan(3) // links and focus rings on a card
    for (const tone of ['neutral', 'info', 'success', 'attention', 'warning', 'danger'] as const) {
      expect(ratio(c[`${tone}Fg` as ColorToken], c[`${tone}Bg` as ColorToken]), `${mode} ${tone} pill`).toBeGreaterThan(4.5)
    }
  })
})

describe('Ant Design theme', () => {
  it('is generated from the tokens, not written separately', () => {
    for (const mode of ['light', 'dark'] as ThemeMode[]) {
      const resolved = theme.getDesignToken(buildAntTheme(mode))
      // In dark mode Ant Design re-derives the accent from our seed, so only light is compared exactly.
      if (mode === 'light') expect(resolved.colorPrimary).toBe(colors.light.action)
      expect(resolved.colorBgLayout).toBe(colors[mode].ground)
      expect(resolved.colorText.toLowerCase()).toBe(colors[mode].ink)
      expect(resolved.borderRadius).toBe(8)
    }
  })

  it('replaces Ant Design’s default tokens inside the provider', () => {
    render(
      <ConfigProvider theme={appTheme}>
        <Probe />
      </ConfigProvider>,
    )
    const probe = screen.getByTestId('token')
    expect(probe.dataset.primary).toBe(colors.light.action)
    expect(probe.dataset.bg).toBe(colors.light.ground)
    expect(probe.dataset.radius).toBe('8')
  })

  it('differs from the default theme (so the override is real)', () => {
    render(<Probe />)
    expect(screen.getByTestId('token').dataset.primary).not.toBe(colors.light.action)
  })

  it('reaches rendered components: a primary button is drawn in the accent colour', () => {
    render(
      <ConfigProvider theme={appTheme}>
        <Button type="primary">Start</Button>
      </ConfigProvider>,
    )
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent ?? '').join('\n')
    expect(css.toLowerCase()).toContain(colors.light.action)
    expect(appTheme.components?.Button?.primaryShadow).toBe('none')
    expect(appTheme.components?.Layout?.siderBg).toBe(colors.light.surface)
  })
})

describe('ThemeProvider', () => {
  it('writes the active mode’s tokens onto the page', () => {
    window.localStorage.setItem('crowdchess.theme', 'dark')
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    const style = document.querySelector('style[data-cc-tokens]')!
    expect(style.textContent).toContain(`--cc-ground: ${colors.dark.ground};`)
    expect(screen.getByTestId('token').dataset.bg).toBe(colors.dark.ground)
    window.localStorage.removeItem('crowdchess.theme')
  })
})
