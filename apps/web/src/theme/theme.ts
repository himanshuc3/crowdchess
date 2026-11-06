import type { ThemeConfig } from 'antd'

/**
 * One set of design tokens for the whole app.
 *
 * The palette comes from the board: a deep green (the dark squares) on warm paper (the light
 * squares), with a single accent. Everything else is derived from these, so pages never pick
 * colours of their own. Radius is soft (8px) and shadows are off by default; panels are separated
 * by borders and space, not elevation.
 */
export const palette = {
  primary: '#2f6f4f', // dark squares
  paper: '#f4f1ea', // page ground
  surface: '#ffffff',
  ink: '#1c2420',
  inkMuted: '#5d6a63',
  border: '#dcd7cb',
  warning: '#b7791f',
  danger: '#b3423a',
} as const

export const appTheme: ThemeConfig = {
  token: {
    colorPrimary: palette.primary,
    colorInfo: palette.primary,
    colorSuccess: '#2f6f4f',
    colorWarning: palette.warning,
    colorError: palette.danger,
    colorBgLayout: palette.paper,
    colorBgContainer: palette.surface,
    colorText: palette.ink,
    colorTextSecondary: palette.inkMuted,
    colorBorder: palette.border,
    colorBorderSecondary: '#e8e4d9',
    borderRadius: 8,
    fontFamily:
      "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    fontSize: 15,
    boxShadow: 'none',
    boxShadowSecondary: '0 6px 20px rgba(28, 36, 32, 0.08)',
    wireframe: false,
  },
  components: {
    Layout: {
      headerBg: palette.surface,
      headerHeight: 56,
      headerPadding: '0 24px',
      siderBg: palette.surface,
      bodyBg: palette.paper,
    },
    Menu: {
      itemBg: palette.surface,
      itemSelectedBg: '#e6efe9',
      itemSelectedColor: palette.primary,
      itemBorderRadius: 8,
    },
    Card: {
      headerFontSize: 15,
      borderRadiusLG: 12,
    },
    Button: {
      primaryShadow: 'none',
      defaultShadow: 'none',
      fontWeight: 500,
    },
  },
}
