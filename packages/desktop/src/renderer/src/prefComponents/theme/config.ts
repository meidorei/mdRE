import { applicationThemes, themeModeKey } from 'common/theme'
import { t } from '@/i18n'

export const themeLabel = (name: string): string => t(`preferences.theme.filter.${name}`)

export const themeModes = (['light', 'dark'] as const).map(mode => {
  const key = themeModeKey(mode)
  return { mode, key, options: applicationThemes.filter(name => themeModeKey(name) === key) }
})

export type ThemeMode = (typeof themeModes)[number]
