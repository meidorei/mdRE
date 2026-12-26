import type { NativeMessage } from './transport'
import { execute } from './shortcuts'

export const isOsx = false
type Send = (channel: string, ...args: unknown[]) => void
let send: Send
let getZoom: () => number
export const bindMenu = (dispatch: (message: NativeMessage) => void, zoom: () => number): void => {
  send = (channel, ...args) => dispatch({ channel, args })
  getZoom = zoom
}
const action = (key: string) => (): void => execute(key, message => send(message.channel, ...message.args))
const ipc = () => window.electron.ipcRenderer

export const app = { quit: () => ipc().send('mt::app-try-quit') }
export const ipcMain = {
  emit: (channel: string): void => {
    if (channel === 'window-reload-by-id') ipc().send('mt::debug-reload')
  }
}
// The macOS role is eliminated from the Windows menu by the isOsx condition.
export const Menu = { sendActionToFirstResponder: (name: string) => document.execCommand(name) }

export const newBlankTab = action('file.new-tab')
export const newEditorWindow = () => ipc().send('mt::cmd-new-editor-window')
export const openFile = () => ipc().send('mt::cmd-open-file')
export const openFolder = () => ipc().send('mt::cmd-open-folder')
export const addFolder = () => ipc().send('mt::cmd-add-folder')
export const openFileOrFolder = (_win: unknown, path: string) => {
  const id = Number(new URLSearchParams(location.search).get('wid'))
  ipc().send('mt::open-file-by-window-id', id, path)
}
export const clearRecentlyUsed = () => ipc().send('menu-clear-recently-used')
export const save = action('file.save')
export const saveAs = action('file.save-as')
export const autoSave = () => ipc().send('mt::cmd-toggle-autosave')
export const moveTo = action('file.move-file')
export const rename = action('file.rename-file')
export const importFile = () => ipc().send('mt::cmd-import-file')
export const exportFile = (_win: unknown, type: string) => send('mt::show-export-dialog', type)
export const exportWithPandoc = (_win: unknown, target: string) => send('mt::export-with-pandoc', target)
export const printDocument = action('file.print')
export const userSetting = action('file.preferences')
export const closeTab = action('file.close-tab')
export const closeWindow = action('file.close-window')
export const editorUndo = action('edit.undo')
export const editorRedo = action('edit.redo')
export const editorCopyAsRich = action('edit.copy-as-rich')
export const editorCopyAsHtml = action('edit.copy-as-html')
export const editorPasteAsPlainText = action('edit.paste-as-plaintext')
export const editorSelectAll = action('edit.select-all')
export const editorDuplicate = action('edit.duplicate')
export const editorCreateParagraph = action('edit.create-paragraph')
export const editorDeleteParagraph = action('edit.delete-paragraph')
export const editorFind = action('edit.find')
export const editorFindNext = action('edit.find-next')
export const editorFindPrevious = action('edit.find-previous')
export const editorReplace = action('edit.replace')
export const findInFolder = action('edit.find-in-folder')
export const screenshot = () => ipc().send('mt::make-screenshot')
export const lineEnding = (_win: unknown, ending: string) => send('mt::set-line-ending', ending)
export const minimizeWindow = () => window.electron.windowControl.minimize()
export const toggleAlwaysOnTop = () => ipc().send('mt::window-toggle-always-on-top')
export const toggleFullScreen = () => window.electron.windowControl.toggleFullScreen()
export const zoomIn = () => send('mt::window-zoom', Math.min(2, getZoom() + 0.125))
export const zoomOut = () => send('mt::window-zoom', Math.max(0.5, getZoom() - 0.125))
export const resetZoom = () => send('mt::window-zoom', 1)
export const selectTheme = (theme: string) => ipc().send('mt::set-user-preference', { theme })
export const setFollowSystemTheme = (followSystemTheme: boolean) => ipc().send('mt::set-user-preference', { followSystemTheme })
export const openHelpDocument = (_win: unknown, doc: 'user-guide' | 'markdown-syntax') => ipc().send('mt::open-help-document', doc)
export const showLicense = () => ipc().send('mt::license', false)
export const openThirdPartyLicenses = () => ipc().send('mt::license', true)
export const showAboutDialog = () => send('mt::about-dialog')
