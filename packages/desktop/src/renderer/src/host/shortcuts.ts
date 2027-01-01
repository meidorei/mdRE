import { isCompositionEvent, setKeyboardLayout } from 'common/localShortcut'
import { isValidAccelerator, toKeyEvent } from 'common/localShortcut/accelerator'
import { equalKeyEvents, isValidKeyBinding, type KeyEvent } from 'common/localShortcut/keymap'
import { keyboardMapper } from 'common/localShortcut/mapper'
import type { NativeMessage } from './transport'

type Dispatch = (message: NativeMessage) => void
const tabNames = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth']
const edit: Record<string, string> = {
  undo: 'undo', redo: 'redo', 'select-all': 'selectAll', 'copy-as-rich': 'copyAsRich',
  'copy-as-html': 'copyAsHtml', 'paste-as-plaintext': 'pasteAsPlainText',
  duplicate: 'duplicate', 'create-paragraph': 'createParagraph', 'delete-paragraph': 'deleteParagraph',
  find: 'find', 'find-next': 'findNext', 'find-previous': 'findPrev', replace: 'replace',
  'find-in-folder': 'findInFolder'
}
const formats: Record<string, string> = {
  strong: 'strong', emphasis: 'em', underline: 'u', superscript: 'sup', subscript: 'sub',
  highlight: 'mark', 'inline-code': 'inline_code', 'inline-math': 'inline_math', strike: 'del',
  hyperlink: 'link', image: 'image', 'clear-format': 'clear'
}
const paragraphs: Record<string, string> = {
  'upgrade-heading': 'upgrade heading', 'degrade-heading': 'degrade heading',
  table: 'table', 'code-fence': 'pre', 'quote-block': 'blockquote', 'math-formula': 'mathblock',
  'html-block': 'html', 'order-list': 'ol-order', 'bullet-list': 'ul-bullet', 'task-list': 'ul-task',
  'loose-list-item': 'loose-list-item', paragraph: 'paragraph', 'horizontal-line': 'hr', 'front-matter': 'front-matter'
}
const actions: Record<string, [string, ...unknown[]]> = {
  'file.new-tab': ['mt::new-untitled-tab', true, ''],
  'file.save': ['mt::editor-ask-file-save'],
  'file.save-as': ['mt::editor-ask-file-save-as'],
  'file.move-file': ['mt::editor-move-file'],
  'file.rename-file': ['mt::editor-rename-file'],
  'file.print': ['mt::show-export-dialog', 'print'],
  'file.close-tab': ['mt::editor-close-tab'],
  'file.export-file.pdf': ['mt::show-export-dialog', 'pdf'],
  'view.read-only-mode': ['mt::toggle-read-only'],
  'view.command-palette': ['mt::show-command-palette'],
  'view.source-code-mode': ['mt::toggle-view-mode-entry', 'sourceCode'],
  'view.typewriter-mode': ['mt::toggle-view-mode-entry', 'typewriter'],
  'view.focus-mode': ['mt::toggle-view-mode-entry', 'focus'],
  'view.toggle-sidebar': ['mt::toggle-view-layout-entry', 'showSideBar'],
  'view.toggle-toc': ['mt::toggle-view-layout-entry', 'showToc'],
  'view.toggle-tabbar': ['mt::toggle-view-layout-entry', 'showTabBar'],
  'view.reload-images': ['mt::invalidate-image-cache'],
  'tabs.cycleForward': ['mt::tabs-cycle-right'],
  'tabs.cycleBackward': ['mt::tabs-cycle-left'],
  'tabs.switchToLeft': ['mt::tabs-cycle-left'],
  'tabs.switchToRight': ['mt::tabs-cycle-right']
}

export const execute = (id: string, dispatch: Dispatch): void => {
  const [group, key] = id.split('.')
  const event = (channel: string, ...args: unknown[]): void => dispatch({ channel, args })
  const index = tabNames.findIndex(name => id === 'tabs.switchTo' + name)
  if (index >= 0) return event('mt::switch-tab-by-index', index)
  if (group === 'edit' && edit[key]) return event('mt::editor-edit-action', edit[key])
  if (group === 'format' && formats[key]) return event('mt::editor-format-action', { type: formats[key] })
  if (group === 'paragraph') {
    const type = /^heading-[1-6]$/.test(key) ? key.replace('-', ' ') : paragraphs[key]
    if (type) return event('mt::editor-paragraph-action', { type })
  }
  if (Object.hasOwn(actions, id)) {
    const [channel, ...args] = actions[id]
    return event(channel, ...args)
  }
  if (id === 'file.close-window') return window.electron.windowControl.close()
  if (id === 'file.preferences') return window.electron.ipcRenderer.send('mt::open-setting-window')
  if (id === 'file.quit') return window.electron.ipcRenderer.send('mt::app-try-quit')
  if (id === 'window.resetZoom') return event('mt::window-zoom', 1)
  if (id === 'window.zoomIn' || id === 'window.zoomOut') {
    void window.electron.ipcRenderer.invoke('mt::preferences::get').then(({ zoom }) => {
      event('mt::window-zoom', id === 'window.zoomIn' ? Math.min(2, zoom + 0.125) : Math.max(0.5, zoom - 0.125))
    }).catch(console.error)
    return
  }
  if (id === 'view.dev-reload' || id === 'view.toggle-dev-tools') {
    if (new URLSearchParams(location.search).get('debug') !== '1') return
    if (id === 'view.dev-reload') window.electron.ipcRenderer.send('mt::debug-reload')
    else window.electron.ipcRenderer.send('mt::debug-tools')
    return
  }
  event('mt::execute-command-by-id', id)
}

export const installShortcuts = (dispatch: Dispatch, initial: Readonly<Record<string, string>>): void => {
  let keys: Array<{ id: string; event: KeyEvent }> = []
  const query = new URLSearchParams(location.search)
  const settings = query.get('type') !== 'editor'
  Object.defineProperty(window, 'MARKTEXT_DEBUG', { value: query.get('debug') === '1' })
  let revision = 0
  const refresh = (): void => {
    const request = ++revision
    void window.electron.ipcRenderer.invoke('mt::keybinding-get-keyboard-info').then(({ layout, keymap }) => {
      if (request === revision) setKeyboardLayout(layout, keymap)
    }).catch(console.error)
  }
  refresh()
  window.addEventListener('focus', refresh)
  window.addEventListener('languagechange', refresh)
  const clipboardKeys = new Map([['edit.copy', 'KeyC'], ['edit.cut', 'KeyX'], ['edit.paste', 'KeyV']])
  const applyBindings = (bindings: Readonly<Record<string, string>>): void => {
    keys = Object.entries(bindings)
      .filter(([, key]) => key && isValidAccelerator(key, 'win32'))
      .map(([id, key]) => ({ id, event: toKeyEvent(key, 'win32') }))
  }
  applyBindings(initial)
  window.electron.ipcRenderer.on('mt::keybindings-response', (_, bindings) => applyBindings(bindings))
  if (settings) window.electron.ipcRenderer.send('mt::request-keybindings')
  // A desktop shortcut may move focus from CodeMirror into MyRE before
  // the key is released. Do not turn its keyup into an editor gesture.
  const releases = new Set<string>()
  window.addEventListener('blur', () => releases.clear())
  window.addEventListener('keyup', event => {
    if (!event.isTrusted || isCompositionEvent(event)) return
    const consumed = releases.delete(event.code) || releases.delete(event.key)
    if (consumed && event.target instanceof Element && event.target.closest('.mu-editor')) {
      event.stopImmediatePropagation()
    }
  }, true)
  window.addEventListener('keydown', event => {
    releases.clear()
    if (event.defaultPrevented || isCompositionEvent(event) || !event.isTrusted) return
    if (!event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && event.key.length === 1) return
    const normalized = keyboardMapper.normalize(event)
    if (!isValidKeyBinding(normalized)) return
    const shortcut = keys.find(entry => equalKeyEvents(entry.event, normalized))
    if (!shortcut) return
    const { id } = shortcut
    if (settings && id !== 'file.close-window' && id !== 'file.close-tab' && id !== 'file.quit') return
    // Leave native editing gestures in text boxes and the browser clipboard
    // pipeline intact. They produce trusted clipboard events consumed by MyRE.
    const nativeKey = clipboardKeys.get(id)
    if (nativeKey === event.code && event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey) return
    const target = event.target
    if (target instanceof Element && target.matches('input,textarea') && !target.closest('.CodeMirror') &&
      ['edit.select-all', 'edit.undo', 'edit.redo', 'edit.paste-as-plaintext'].includes(id)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (/^(view|tabs|window|file)\./.test(id)) {
      releases.add(event.code)
      if (event.ctrlKey) releases.add('Control')
      if (event.shiftKey) releases.add('Shift')
      if (event.altKey) releases.add('Alt')
      if (event.metaKey) releases.add('Meta')
    }
    if (nativeKey) window.electron.ipcRenderer.send('mt::native-edit', id.slice(5))
    else if (settings && id === 'file.close-tab') window.electron.windowControl.close()
    else execute(id, dispatch)
  }, true)
}
