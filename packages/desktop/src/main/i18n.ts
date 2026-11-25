import { getTranslation } from 'common/i18n'
import { DEFAULT_LANGUAGE } from 'common/appIdentity'
import { BrowserWindow } from 'electron'

let currentLanguage: string = DEFAULT_LANGUAGE

export function t(key: string, params: Record<string, string | number> = {}): string {
  return getTranslation(key, currentLanguage, params)
}

export function getCurrentLanguage(): string {
  return currentLanguage
}

export function setLanguage(language: string): void {
  currentLanguage = language

  const windows = BrowserWindow.getAllWindows()
  windows.forEach((window) => {
    if (window && !window.isDestroyed()) {
      window.webContents.send('language-changed', language)
    }
  })
}
