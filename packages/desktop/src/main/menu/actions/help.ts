import { readFile } from 'fs/promises'
import path from 'path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import log from 'electron-log'
import type { HelpDocument } from '@shared/types/ipc'
import { t } from '../../i18n'
import { openFileOrFolder } from './file'

const helpFiles: Record<HelpDocument, string> = {
  'user-guide': 'README.md',
  'markdown-syntax': 'MARKDOWN_SYNTAX.md'
}

const repositoryRoot = (): string => path.resolve(app.getAppPath(), '..', '..')

export const openHelpDocument = (win: BrowserWindow | null, document: HelpDocument): void => {
  const root = app.isPackaged ? process.resourcesPath : repositoryRoot()
  openFileOrFolder(win, path.join(root, 'docs', 'user', helpFiles[document]), { readOnly: true })
}

ipcMain.on('mt::open-help-document', (event, document: unknown) => {
  if (document === 'user-guide' || document === 'markdown-syntax') {
    openHelpDocument(BrowserWindow.fromWebContents(event.sender), document)
  }
})

export const showLicense = async(win: BrowserWindow | undefined): Promise<void> => {
  const filename = app.isPackaged
    ? path.join(process.resourcesPath, 'LICENSE.txt')
    : path.join(repositoryRoot(), 'LICENSE')

  try {
    const detail = await readFile(filename, 'utf8')
    const title = t('menu.help.license')
    const options = { type: 'info' as const, title, message: title, detail }
    if (win && !win.isDestroyed()) {
      await dialog.showMessageBox(win, options)
    } else {
      await dialog.showMessageBox(options)
    }
  } catch (error) {
    log.error('Failed to show the application license', error)
  }
}

export const openThirdPartyLicenses = async(): Promise<void> => {
  const directory = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'build')
  const error = await shell.openPath(path.join(directory, 'THIRD-PARTY-LICENSES.txt'))
  if (error) {
    log.error('Failed to open third-party licenses', error)
  }
}

export const showAboutDialog = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::about-dialog')
  }
}
