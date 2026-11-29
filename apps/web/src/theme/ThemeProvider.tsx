import { ConfigProvider } from 'antd'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { buildAntTheme } from './theme'
import { cssVariables, type ThemeMode } from './tokens'

/** What the person chose: a fixed mode, or follow the operating system. */
export type ThemePreference = ThemeMode | 'system'

const STORAGE_KEY = 'crowdchess.theme'

interface ThemeContextValue {
  /** The mode actually in effect. */
  mode: ThemeMode
  preference: ThemePreference
  setPreference: (next: ThemePreference) => void
}

const ThemeContext = createContext<ThemeContextValue>({ mode: 'light', preference: 'system', setPreference: () => {} })

export const useTheme = () => useContext(ThemeContext)

function systemMode(): ThemeMode {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

function storedPreference(): ThemePreference {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return value === 'light' || value === 'dark' || value === 'system' ? value : 'system'
  } catch {
    return 'system'
  }
}

/**
 * Applies the tokens: writes them as `--cc-*` custom properties on `:root` and hands the same values to
 * Ant Design. The only component that decides which mode is showing.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(storedPreference)
  const [system, setSystem] = useState<ThemeMode>(systemMode)

  useEffect(() => {
    let query: MediaQueryList
    try {
      query = window.matchMedia('(prefers-color-scheme: dark)')
    } catch {
      return
    }
    const onChange = () => setSystem(query.matches ? 'dark' : 'light')
    query.addEventListener?.('change', onChange)
    return () => query.removeEventListener?.('change', onChange)
  }, [])

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      /* private mode: the choice lasts for this visit only */
    }
  }, [])

  const mode: ThemeMode = preference === 'system' ? system : preference
  const antTheme = useMemo(() => buildAntTheme(mode), [mode])
  const value = useMemo(() => ({ mode, preference, setPreference }), [mode, preference, setPreference])

  return (
    <ThemeContext.Provider value={value}>
      <style data-cc-tokens>{cssVariables(mode)}</style>
      <ConfigProvider theme={antTheme}>{children}</ConfigProvider>
    </ThemeContext.Provider>
  )
}
