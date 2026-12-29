import type { Menu, MenuItem, MenuItemConstructorOptions } from 'electron'
import type ShortcutHandler from '../../../main/keyboard/shortcutHandler'
import type Preference from '../../../main/preferences'
import edit from '../../../main/menu/templates/edit'
import file from '../../../main/menu/templates/file'
import format from '../../../main/menu/templates/format'
import help from '../../../main/menu/templates/help'
import paragraph from '../../../main/menu/templates/paragraph'
import theme from '../../../main/menu/templates/theme'
import view from '../../../main/menu/templates/view'
import windowMenu from '../../../main/menu/templates/window'
import { applyReadingMenu } from '../../../main/menu/readingMode'
import { updateSelectionMenus } from '../../../main/menu/actions/paragraph'
import { updateFormatMenu } from '../../../main/menu/actions/format'
import { viewLayoutChanged } from '../../../main/menu/actions/view'
import { popupContextMenu, type ContextMenuItem } from '@/contextMenu/popupMenu'
import type { MenuPopupPosition } from '@shared/types/menu'
import type { MenuState } from './menuState'
import type { NativeMessage } from './transport'
import {
  getCOPY, getCUT, getPASTE, getCopyAsHtml, getCopyAsRich, getInsertAfter, getInsertBefore,
  getPasteAsPlainText, SEPARATOR
} from '../../../main/contextMenu/editor/menuItems'
import { t } from '@/i18n'
import bus from '@/bus'
import { bindMenu } from './menuActions'

// The existing menu reducers address entries by id. Give them a temporary
// mutable tree and serialize only labels, accelerators and state to Windows.
const model = (template: MenuItemConstructorOptions[]): Menu => {
  const byId = new Map<string, MenuItem>()
  const group = (list: MenuItemConstructorOptions[]): Menu => {
    const items = list.filter(item => item.visible !== false).map(entry => {
      const item = {
        ...entry,
        enabled: entry.enabled !== false,
        checked: !!entry.checked,
        submenu: Array.isArray(entry.submenu) ? group(entry.submenu) : undefined
      } as unknown as MenuItem
      if (item.id) byId.set(item.id, item)
      return item
    })
    return { items, getMenuItemById: (id: string) => byId.get(id) } as unknown as Menu
  }
  return group(template)
}

export interface EditorContext {
  canCopy: boolean
  spelling?: { word: string; suggestions: string[] | null; range?: Range }
}

const contextItems = (context: EditorContext, menu: Menu, dispatch: (message: NativeMessage) => void): Menu => {
  const { canCopy, spelling } = context
  const ipc = window.electron.ipcRenderer
  const commands: MenuItemConstructorOptions[] = []
  if (spelling) {
    const submenu: MenuItemConstructorOptions[] = [{
      label: t('contextMenu.changeLanguage'),
      click: () => dispatch({ channel: 'mt::spelling-show-switch-language', args: [] })
    }]
    const { word, suggestions, range } = spelling
    if (word && suggestions) {
      submenu.push({
        label: t('contextMenu.addToDictionary'),
        click: () => { void ipc.invoke('mt::spellchecker-add-word', word).catch(console.error) }
      })
      if (suggestions.length) submenu.push(SEPARATOR)
      for (const replacement of suggestions) {
        submenu.push({
          label: replacement,
          click: () => {
            if (range) {
              if (!range.startContainer.isConnected || range.toString() !== word) return
              const selection = document.getSelection()
              selection?.removeAllRanges()
              selection?.addRange(range)
            }
            dispatch({ channel: 'mt::spelling-replace-misspelling', args: [{ word, replacement }] })
          }
        })
      }
    } else {
      submenu.push({
        label: t('contextMenu.editDictionary'),
        click: () => ipc.send('mt::spelling-edit-dictionary')
      })
    }
    commands.push({ label: t('contextMenu.spelling'), submenu }, SEPARATOR)
  }
  commands.push(getInsertBefore(), getInsertAfter(), SEPARATOR)
  const editor = model(commands)
  if (!menu.getMenuItemById('sourceCodeModeMenuItem')?.checked && !menu.getMenuItemById('readOnlyModeMenuItem')?.checked) {
    for (const id of ['paragraphMenuEntry', 'formatMenuItem']) {
      const group = menu.getMenuItemById(id)
      if (group) editor.items.push(group)
    }
    editor.items.push(...model([SEPARATOR]).items)
  }
  editor.items.push(...model([
    { ...getCUT(), enabled: canCopy }, { ...getCOPY(), enabled: canCopy }, getPASTE(), SEPARATOR,
    { ...getCopyAsRich(), enabled: canCopy }, { ...getCopyAsHtml(), enabled: canCopy }, getPasteAsPlainText()
  ]).items)
  return editor
}

export const items = async(
  state: MenuState,
  dispatch: (message: NativeMessage) => void,
  context?: EditorContext
): Promise<ContextMenuItem[]> => {
  const ipc = window.electron.ipcRenderer
  const [preferences, recent, alwaysOnTop] = await Promise.all([
    ipc.invoke('mt::preferences::get'),
    context ? [] : ipc.invoke('mt::get-recently-used-documents'),
    context ? false : ipc.invoke('mt::win::is-always-on-top')
  ])
  bindMenu(dispatch, () => preferences.zoom)
  const shortcuts = { getAccelerator: (key: string) => state.bindings[key] || null } as ShortcutHandler
  const prefs = {
    getAll: () => preferences,
    getItem: (key: keyof typeof preferences) => preferences[key]
  } as unknown as Preference
  const helpMenu = help()
  if (Array.isArray(helpMenu.submenu)) {
    helpMenu.submenu.splice(-1, 0, {
      label: t('updates.check'),
      click() { bus.emit('checkForUpdates') }
    })
  }
  const fileMenu = file(shortcuts, prefs, recent.map(entry => entry.pathname))
  if (Array.isArray(fileMenu.submenu)) {
    const index = fileMenu.submenu.findIndex(item => item.id === 'fileImportMenuItem')
    if (index >= 0) {
      fileMenu.submenu.splice(index + 1, 0, {
        id: 'fileImportReviewMenuItem',
        label: t('menu.file.importReview'),
        click: () => ipc.send('mt::cmd-import-file', 'review')
      })
    }
  }
  const menu = model([
    fileMenu,
    edit(shortcuts), paragraph(shortcuts, prefs), format(shortcuts), windowMenu(shortcuts),
    theme(prefs), view(shortcuts), helpMenu
  ])
  const pinned = menu.getMenuItemById('alwaysOnTopMenuItem')
  if (pinned) pinned.checked = alwaysOnTop
  viewLayoutChanged(menu, state.layout)
  updateSelectionMenus(menu, state.selection)
  updateFormatMenu(menu, state.formats)
  if (state.layout.sourceCode) {
    for (const key of ['paragraphMenuEntry', 'formatMenuItem']) {
      menu.getMenuItemById(key)?.submenu?.items.forEach(item => { item.enabled = false })
    }
  }
  for (const ending of ['crlf', 'lf']) {
    const entry = menu.getMenuItemById(ending + 'LineEndingMenuEntry')
    if (entry) entry.checked = state.lineEnding === ending
  }
  applyReadingMenu(menu, state.readOnly, state.document)
  const target = {
    webContents: {
      send: (channel: string, ...args: unknown[]) => dispatch({ channel, args }),
      toggleDevTools: () => ipc.send('mt::debug-tools')
    }
  }
  const serialize = (menu: Menu): ContextMenuItem[] => menu.items.map(item => ({
    id: item.id,
    type: item.type,
    role: item.role,
    label: item.label,
    enabled: item.enabled,
    checked: item.checked,
    accelerator: item.accelerator ?? undefined,
    submenu: item.submenu && serialize(item.submenu),
    click: () => {
      if (item.role && ['copy', 'cut', 'paste', 'selectAll'].includes(item.role)) {
        ipc.send('mt::native-edit', item.role)
        return
      }
      if (item.type === 'checkbox') item.checked = !item.checked
      if (item.type === 'radio') item.checked = true
      // Before Electron builds a MenuItem, a factory's click signature is
      // (menuItem, focusedWindow), distinct from the installed native callback.
      const run = item.click as unknown as MenuItemConstructorOptions['click']
      run?.(item, target as never, undefined as never)
    }
  }))
  return serialize(context ? contextItems(context, menu, dispatch) : menu)
}

export const popup = async(
  state: MenuState,
  position: MenuPopupPosition,
  dispatch: (message: NativeMessage) => void,
  context?: EditorContext
): Promise<void> => {
  popupContextMenu(await items(state, dispatch, context), position)
}
