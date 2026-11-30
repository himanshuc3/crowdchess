import type { ThemeConfig } from 'antd'
import { colors as c, font, layout, radius } from './tokens'

/**
 * Ant Design's theme, derived from the tokens in `tokens.ts`. Nothing here picks a value of its own:
 * change a token and both the stylesheet (`--cc-*`) and these components follow.
 *
 * Ant Design resolves tokens in JavaScript (it computes hover and disabled shades from them), so it
 * needs the literal values; it cannot take `var(--cc-…)`. That is why this adapter exists.
 */
export const appTheme: ThemeConfig = {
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
    colorBgLayout: c.canvas,
    colorBgContainer: c.surface,
    colorBgElevated: c.surface,
    colorText: c.ink,
    colorTextSecondary: c.inkMuted,
    colorTextLightSolid: c.onAction,
    colorBorder: c.border,
    colorBorderSecondary: c.borderSubtle,
    colorSplit: c.borderSubtle,
    borderRadius: radius.md,
    borderRadiusSM: radius.sm,
    borderRadiusLG: radius.lg,
    controlHeight: 36,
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
      headerBg: 'transparent',
      headerHeight: layout.topbarHeight,
      headerPadding: '0 32px',
      siderBg: c.surface,
      bodyBg: c.canvas,
      triggerBg: c.surface,
      triggerColor: c.inkMuted,
    },
    Menu: {
      itemBg: c.surface,
      itemColor: c.inkMuted,
      itemSelectedBg: c.actionSoft,
      itemSelectedColor: c.action,
      itemHoverBg: c.sunken,
      itemHoverColor: c.ink,
      itemBorderRadius: radius.md,
      itemHeight: 40,
    },
    Card: {
      headerFontSize: font.size.lg,
      borderRadiusLG: radius.lg,
      headerHeight: 56,
    },
    Table: {
      headerBg: 'transparent',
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
    Alert: { borderRadiusLG: radius.md },
  },
}
