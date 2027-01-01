import type { BrowserWindow, MenuItemConstructorOptions } from 'electron'
import * as actions from '../actions/help'
import { t } from '../../i18n'

export default function(): MenuItemConstructorOptions {
  const submenu: MenuItemConstructorOptions[] = [
    {
      label: t('commands.docs.userGuide'),
      click(_menuItem, win) {
        actions.openHelpDocument((win as BrowserWindow | undefined) ?? null, 'user-guide')
      }
    },
    {
      label: t('menu.help.markdownReference'),
      click(_menuItem, win) {
        actions.openHelpDocument((win as BrowserWindow | undefined) ?? null, 'markdown-syntax')
      }
    },
    { type: 'separator' },
    {
      label: t('menu.help.license'),
      click(_menuItem, win) {
        void actions.showLicense(win as BrowserWindow | undefined)
      }
    },
    {
      label: t('menu.help.thirdPartyLicenses'),
      click() {
        void actions.openThirdPartyLicenses()
      }
    }
  ]

  if (process.platform !== 'darwin') {
    submenu.push(
      { type: 'separator' },
      {
        label: t('menu.help.about'),
        click(_menuItem, win) {
          actions.showAboutDialog(win as BrowserWindow | undefined)
        }
      }
    )
  }

  return { id: 'helpMenu', label: t('menu.help.help'), role: 'help', submenu }
}
