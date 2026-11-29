import { theme as antTheme, type ThemeConfig } from 'antd'
import { colors, font, layout, radius, type ThemeMode } from './tokens'

/**
 * Ant Design's theme, derived from the tokens in `tokens.ts`. Nothing here picks a value of its own:
 * change a token and both the stylesheet (`--cc-*`) and these components follow.
 *
 * Ant Design resolves tokens in JavaScript (it computes hover and disabled shades from them), so it
 * needs the literal values; it cannot take `var(--cc-…)`. That is why this adapter exists.
 */
export function buildAntTheme(mode: ThemeMode): ThemeConfig {
  const c = colors[mode]
  return {
    algorithm: mode === 'dark' ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm,
    token: {
      colorPrimary: c.action,
      colorPrimaryHover: c.actionHover,
      colorPrimaryActive: c.actionActive,
      colorInfo: c.infoFg,
      colorSuccess: c.successFg,
      colorWarning: c.attentionFg,
      colorError: c.dangerFg,
      colorLink: c.action,
      colorLinkHover: c.actionHover,
      colorBgBase: c.surface,
      colorBgLayout: c.ground,
      colorBgContainer: c.surface,
      colorBgElevated: c.surface,
      colorTextBase: c.ink,
      colorText: c.ink,
      colorTextSecondary: c.inkMuted,
      colorTextLightSolid: c.onAction,
      colorBorder: c.border,
      colorBorderSecondary: c.borderSubtle,
      colorSplit: c.borderSubtle,
      borderRadius: radius.md,
      borderRadiusSM: radius.sm,
      borderRadiusLG: radius.lg,
      fontFamily: font.family,
      fontFamilyCode: font.mono,
      fontSize: font.size.md,
      fontSizeSM: font.size.sm,
      fontSizeLG: font.size.lg,
      fontSizeHeading2: font.size.xxl,
      fontSizeHeading3: font.size.xl,
      fontWeightStrong: font.weight.strong,
      boxShadow: 'none',
      boxShadowSecondary: c.shadowFloat,
      wireframe: false,
    },
    components: {
      Layout: {
        headerBg: c.surface,
        headerHeight: layout.headerHeight,
        headerPadding: '0 24px',
        siderBg: c.surface,
        bodyBg: c.ground,
        triggerBg: c.surface,
        triggerColor: c.inkMuted,
      },
      Menu: {
        itemBg: c.surface,
        itemSelectedBg: c.actionSoft,
        itemSelectedColor: c.action,
        itemHoverBg: c.sunken,
        itemBorderRadius: radius.md,
      },
      Card: {
        headerFontSize: font.size.md,
        borderRadiusLG: radius.lg,
        headerHeight: 48,
      },
      Table: {
        headerBg: c.sunken,
        headerColor: c.inkMuted,
        rowHoverBg: c.sunken,
        borderColor: c.borderSubtle,
      },
      Button: {
        primaryShadow: 'none',
        defaultShadow: 'none',
        dangerShadow: 'none',
        fontWeight: font.weight.medium,
        primaryColor: c.onAction,
      },
      Steps: { colorPrimary: c.action },
      Alert: { borderRadiusLG: radius.md },
    },
  }
}

/** The light theme, for callers that do not follow the colour mode. */
export const appTheme: ThemeConfig = buildAntTheme('light')
