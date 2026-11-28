import { Menu, MenuItem, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import {
  getCUT,
  getCOPY,
  getPASTE,
  getCopyAsRich,
  getCopyAsHtml,
  getPasteAsPlainText,
  getLookUp,
  SEPARATOR,
  getInsertBefore,
  getInsertAfter
} from './menuItems'
import spellcheckMenuBuilder from './spellcheck'
import { t } from '../../i18n'
import { isOsx } from '../../config'

interface ContextMenuParams {
  isEditable: boolean
  hasImageContents?: boolean
  selectionText: string
  inputFieldType?: string
  editFlags: {
    canCut: boolean
    canCopy: boolean
    canPaste: boolean
    canEditRichly: boolean
  }
  misspelledWord?: string
  dictionarySuggestions?: string[]
  // Coordinates of the context-menu request. Electron names them `x`/`y` on
  // the params (not the event); the renderer passes them through unchanged.
  x: number
  y: number
}

type ContextMenuEvent = {
  preventDefault?: () => void
  readonly defaultPrevented?: boolean
}

function copyCommand(item: MenuItem, win: BrowserWindow): MenuItemConstructorOptions {
  return {
    id: item.id,
    type: item.type,
    label: item.label,
    enabled: item.enabled,
    visible: item.visible,
    checked: item.checked,
    accelerator: item.accelerator ?? undefined,
    registerAccelerator: false,
    submenu: item.submenu?.items.map(child => copyCommand(child, win)),
    click: (_copy, _focusedWindow, event) => item.click(event, win, win.webContents)
  }
}

function documentCommands(menu: Menu | null, win: BrowserWindow): MenuItemConstructorOptions[] {
  if (!menu || menu.getMenuItemById('sourceCodeModeMenuItem')?.checked ||
    menu.getMenuItemById('readOnlyModeMenuItem')?.checked) return []

  const commands = ['paragraphMenuEntry', 'formatMenuItem']
    .map(id => menu.getMenuItemById(id))
    .filter((item): item is MenuItem => !!item)
    .map(item => copyCommand(item, win))
  return commands.length ? [...commands, SEPARATOR] : []
}

const getContextItems = (menu: Menu | null, win: BrowserWindow): MenuItemConstructorOptions[] => [
  getInsertBefore(),
  getInsertAfter(),
  SEPARATOR,
  ...documentCommands(menu, win),
  getCUT(),
  getCOPY(),
  getPASTE(),
  SEPARATOR,
  getCopyAsRich(),
  getCopyAsHtml(),
  getPasteAsPlainText()
]

const isInsideEditor = (params: ContextMenuParams): boolean => {
  const { isEditable, editFlags, inputFieldType } = params
  // WORKAROUND for Electron#32102: `params.spellcheckEnabled` is always false. Try to detect the editor container via other information.
  return isEditable && !inputFieldType && !!editFlags.canEditRichly
}

export const showEditorContextMenu = (
  win: BrowserWindow,
  event: ContextMenuEvent,
  params: ContextMenuParams,
  isSpellcheckerEnabled: boolean,
  windowMenu: Menu | null
): void => {
  const {
    isEditable,
    hasImageContents,
    selectionText,
    editFlags,
    misspelledWord,
    dictionarySuggestions
  } = params

  // NOTE: We have to get the word suggestions from this event because `webFrame.getWordSuggestions` and
  //       `webFrame.isWordMisspelled` doesn't work on Windows (Electron#28684).

  if (isInsideEditor(params) && !hasImageContents) {
    const hasText = selectionText.trim().length > 0
    const canCopy = hasText && editFlags.canCut && editFlags.canCopy
    const isMisspelled = isEditable && !!selectionText && !!misspelledWord

    const menu = new Menu()
    if (isOsx && hasText) {
      menu.append(new MenuItem(getLookUp(selectionText)))
      menu.append(new MenuItem(SEPARATOR))
    }

    if (isSpellcheckerEnabled) {
      const spellingSubmenu = spellcheckMenuBuilder(
        isMisspelled,
        misspelledWord,
        dictionarySuggestions
      )
      menu.append(
        new MenuItem({
          label: t('contextMenu.spelling'),
          submenu: spellingSubmenu as Electron.MenuItemConstructorOptions[]
        })
      )
      menu.append(new MenuItem(SEPARATOR))
    }

    const contextItems = getContextItems(windowMenu, win)
    const copyItemIds = new Set([
      'cutMenuItem',
      'copyMenuItem',
      'copyAsHtmlMenuItem',
      'copyAsRichMenuItem'
    ])
    contextItems.forEach((item) => {
      if (item.id && copyItemIds.has(item.id)) {
        item.enabled = canCopy
      }
      menu.append(new MenuItem(item))
    })
    // The original JS passes an array literal here, which Electron treats as
    // the options object. Cast to satisfy the typed overload.
    // The original JS passed an array literal — Electron tolerated it. The
    // typed overload wants an options object, so produce one explicitly.
    // `event` is intentionally unused (params carries x/y); the function
    // signature keeps it to mirror the webContents.on('context-menu', ...)
    // (event, params) shape.
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    event
    menu.popup({ window: win, x: params.x, y: params.y })
  }
}
