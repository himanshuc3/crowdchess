import { Segmented } from 'antd'
import { useTheme, type ThemePreference } from '../theme/ThemeProvider'

const OPTIONS: { label: string; value: ThemePreference }[] = [
  { label: 'Auto', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
]

/** Chooses light, dark or follow-the-system. The choice is remembered in this browser. */
export function ThemeToggle() {
  const { preference, setPreference } = useTheme()
  return <Segmented className="cc-theme-toggle" size="small" aria-label="Colour theme" options={OPTIONS} value={preference} onChange={(v) => setPreference(v as ThemePreference)} />
}
