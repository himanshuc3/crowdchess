import { ConfigProvider } from 'antd'
import type { ReactNode } from 'react'
import { appTheme } from './theme'
import { cssVariables } from './tokens'

/**
 * Applies the tokens: writes them as `--cc-*` custom properties on `:root` and hands the same values to
 * Ant Design. Wrap the app in this once.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <>
      <style data-cc-tokens>{cssVariables()}</style>
      <ConfigProvider theme={appTheme}>{children}</ConfigProvider>
    </>
  )
}
