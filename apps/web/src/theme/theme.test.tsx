import { Button, ConfigProvider, theme } from 'antd'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { appTheme, palette } from './theme'

function Probe() {
  const { token } = theme.useToken()
  return <output data-testid="token" data-primary={token.colorPrimary} data-bg={token.colorBgLayout} data-radius={token.borderRadius} />
}

describe('custom theme', () => {
  it('replaces Ant Design’s default tokens inside the provider', () => {
    render(
      <ConfigProvider theme={appTheme}>
        <Probe />
      </ConfigProvider>,
    )
    const probe = screen.getByTestId('token')
    expect(probe.dataset.primary).toBe(palette.primary)
    expect(probe.dataset.bg).toBe(palette.paper)
    expect(probe.dataset.radius).toBe('8')
  })

  it('differs from the default theme (so the override is real)', () => {
    render(<Probe />)
    expect(screen.getByTestId('token').dataset.primary).not.toBe(palette.primary)
  })

  it('reaches rendered components: a primary button is drawn in the brand colour', () => {
    render(
      <ConfigProvider theme={appTheme}>
        <Button type="primary">Start</Button>
      </ConfigProvider>,
    )
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent ?? '').join('\n')
    expect(css.toLowerCase()).toContain(palette.primary)
  })

  it('applies component-level overrides, not just global tokens', () => {
    render(
      <ConfigProvider theme={appTheme}>
        <Button type="primary">Start</Button>
      </ConfigProvider>,
    )
    const resolved = theme.getDesignToken(appTheme)
    expect(resolved.colorPrimary).toBe(palette.primary)
    expect(appTheme.components?.Button?.primaryShadow).toBe('none')
    expect(appTheme.components?.Layout?.siderBg).toBe(palette.surface)
  })

  it('avoids violet, per the design rules: the primary colour is a green', () => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(palette.primary.slice(i, i + 2), 16))
    expect(g).toBeGreaterThan(r)
    expect(g).toBeGreaterThan(b)
  })

  it('keeps body text readable on the page ground (WCAG AA contrast, 4.5:1)', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
    expect(ratio(palette.ink, palette.paper)).toBeGreaterThan(4.5)
    expect(ratio(palette.inkMuted, palette.paper)).toBeGreaterThan(4.5)
    expect(ratio('#ffffff', palette.primary)).toBeGreaterThan(4.5) // text on a primary button
  })
})
