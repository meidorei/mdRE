import { type MenuItemConstructorOptions } from 'electron'
import { applicationThemes, resolveApplicationTheme, type ApplicationTheme } from '../../../common/theme'
import * as actions from '../actions/theme'
import { t } from '../../i18n'
import type Preference from '../../preferences'

export default function(userPreference: Preference): MenuItemConstructorOptions {
  const preferences = userPreference.getAll() as { theme?: string; followSystemTheme?: boolean }
  const { followSystemTheme } = preferences
  const theme = resolveApplicationTheme(preferences.theme)
  const isThemeSelectionEnabled = !followSystemTheme

  const themeRadio = (id: ApplicationTheme): MenuItemConstructorOptions => ({
    label: t(`preferences.theme.filter.${id}`),
    type: 'radio',
    id,
    enabled: isThemeSelectionEnabled,
    checked: theme === id,
    click() {
      actions.selectTheme(id)
    }
  })

  const submenu: MenuItemConstructorOptions[] = [
    {
      label: t('preferences.theme.followSystemTheme'),
      type: 'checkbox',
      id: 'follow-system-theme',
      checked: !!followSystemTheme,
      click(menuItem) {
        actions.setFollowSystemTheme(menuItem.checked)
      }
    }
  ]

  if (!isThemeSelectionEnabled) {
    submenu.push({
      label: t('menu.theme.followThemDisabled'),
      enabled: false
    })
  }

  submenu.push({ type: 'separator' }, ...applicationThemes.map(themeRadio))

  return {
    label: t('menu.theme.theme'),
    id: 'themeMenu',
    submenu
  }
}
