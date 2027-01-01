import type { SelectionState } from '../../../main/menu/actions/paragraph'
import type { MenuPopupPosition, MenuTemplate } from '@shared/types/menu'
import type { ContextMenuItem } from '@/contextMenu/popupMenu'
import type { NativeMessage } from './transport'
import type { EditorContext } from './applicationMenu'

export interface SpellingState { enabled: boolean; language: string }

const wordAt = (event: MouseEvent, language: string): Range | undefined => {
  const position = document.caretPositionFromPoint(event.clientX, event.clientY)
  const node = position?.offsetNode
  if (!(node instanceof Text) || !position || !node.parentElement?.closest('.mu-content')) return
  let segmenter: Intl.Segmenter
  try {
    segmenter = new Intl.Segmenter(language, { granularity: 'word' })
  } catch {
    segmenter = new Intl.Segmenter('en-US', { granularity: 'word' })
  }
  const parts = segmenter.segment(node.data)
  const part = parts.containing(position.offset) ?? parts.containing(position.offset - 1)
  if (!part?.isWordLike) return
  const range = new Range()
  range.setStart(node, part.index)
  range.setEnd(node, part.index + part.segment.length)
  return range
}

export class MenuState {
  selection: SelectionState = { affiliation: {} }
  formats: Record<string, boolean> = {}
  layout: Record<string, unknown> = {}
  bindings: Readonly<Record<string, string>> = {}
  readOnly = false
  document = true
  lineEnding = 'crlf'

  private invalidateBar?: () => void
  private nextCommand = 0
  private choices = new Map<number, () => void>()

  constructor(private readonly dispatch: (message: NativeMessage) => void) {}

  async applicationItems(): Promise<MenuTemplate> {
    const choices = new Map<number, () => void>()
    this.choices = choices
    const { items } = await import('./applicationMenu')
    const describe = (entries: ContextMenuItem[], enabled = true): MenuTemplate => entries.map(entry => {
      const commandId = ++this.nextCommand
      const available = enabled && entry.enabled !== false
      if (available && entry.click && !entry.submenu) choices.set(commandId, entry.click)
      return {
        commandId, id: entry.id, label: entry.label, accelerator: entry.accelerator,
        type: entry.type as MenuTemplate[number]['type'], enabled: available, checked: entry.checked,
        submenu: entry.submenu && describe(entry.submenu, available)
      }
    })
    return describe(await items(this, this.dispatch))
  }

  installMenuBar(): void {
    const ipc = window.electron.ipcRenderer
    let handlers = new Map<string, () => void>()
    let timer = 0
    let running = false
    let queued = false
    let installed = ''
    const rebuild = async(): Promise<void> => {
      if (running) {
        queued = true
        return
      }
      running = true
      try {
        const { items } = await import('./applicationMenu')
        const bar = await items(this, this.dispatch)
        const next = new Map<string, () => void>()
        const template = (entries: ContextMenuItem[], parent: string): MenuTemplate => entries.map((item, index) => {
          const id = parent + '/' + index
          if (item.click) next.set(id, item.click)
          return {
            id, label: item.label, enabled: item.enabled, checked: item.checked,
            type: item.type as MenuTemplate[number]['type'], accelerator: item.accelerator,
            submenu: item.submenu && template(item.submenu, id)
          }
        })
        const model = template(bar, '')
        const key = JSON.stringify(model)
        if (installed !== key) {
          await ipc.invoke('mt::menu::set-bar', model)
          installed = key
        }
        handlers = next
      } finally {
        running = false
        if (queued) {
          queued = false
          this.invalidateBar?.()
        }
      }
    }
    this.invalidateBar = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => { void rebuild().catch(console.error) }, 70)
    }
    ipc.on('mt::menu::bar-click', (_, id) => {
      handlers.get(id)?.()
      installed = ''
      this.invalidateBar?.()
    })
    ipc.on('mt::preferences::changed', this.invalidateBar)
    ipc.on('mt::menu::bar-refresh', this.invalidateBar)
    ipc.on('mt::keybindings-response', this.invalidateBar)
    ipc.on('language-changed', this.invalidateBar)
    this.invalidateBar()
  }

  installEditorMenu(initial: SpellingState): void {
    const ipc = window.electron.ipcRenderer
    let spelling = initial
    let revision = 0
    let clear: (() => void) | undefined
    const refresh = (state: SpellingState): void => {
      spelling = state
      const generation = ++revision
      clear?.()
      clear = undefined
      if (state.enabled && CSS.highlights) {
        void import('./spelling').then(({ markSpelling }) => {
          if (generation === revision) clear = markSpelling()
        }).catch(console.error)
      }
    }
    ipc.on('mt::spelling-changed', (_, state) => refresh(state))
    refresh(initial)
    window.addEventListener('contextmenu', event => {
      const el = event.target
      if (event.defaultPrevented || !event.isTrusted || !(el instanceof Element) ||
        !el.closest('.mu-editor[contenteditable="true"]') || el.closest('img,input,textarea,[contenteditable="false"]')) return
      event.preventDefault()
      const open = async(): Promise<void> => {
        const position = { x: event.clientX, y: event.clientY }
        const context: EditorContext = { canCopy: !!document.getSelection()?.toString().trim() }
        if (spelling.enabled) {
          const range = wordAt(event, spelling.language)
          const word = range?.toString() ?? ''
          const suggestions = word ? await ipc.invoke('mt::spellchecker-suggest', word).catch(() => null) : null
          context.spelling = { range, word, suggestions }
          if (suggestions && range?.startContainer.isConnected && !context.canCopy) {
            const selection = document.getSelection()
            selection?.removeAllRanges()
            selection?.addRange(range)
            context.canCopy = true
          }
        }
        const { popup } = await import('./applicationMenu')
        if (el.isConnected) await popup(this, position, this.dispatch, context)
      }
      void open().catch(console.error)
    })
  }

  // A menu is built at popup time. Cursor movement only replaces local state.
  handle(channel: string, args: unknown[]): boolean {
    const [first, value] = args
    switch (channel) {
      case 'mt::editor-selection-changed':
        this.selection = value as SelectionState
        break
      case 'mt::update-format-menu':
        this.formats = value as Record<string, boolean>
        break
      case 'mt::update-line-ending-menu':
        this.lineEnding = String(value)
        break
      case 'mt::update-sidebar-menu':
        this.layout.showSideBar = !!value
        break
      case 'mt::view-layout-changed':
        Object.assign(this.layout, value)
        break
      case 'mt::set-editor-format-menus-enabled':
        // Entering source disables both menus. On exit the renderer normally
        // sends layout.sourceCode = false followed by a selection update,
        // without a separate "enable" message. Keep one source of truth.
        this.layout.sourceCode = !value
        break
      case 'mt::update-document-mode':
        this.readOnly = !!first
        this.document = value !== false
        break
      case 'mt::menu::activate-item': {
        const action = this.choices.get(first as number)
        if (action) {
          this.choices.clear()
          action()
        }
        break
      }
      case 'mt::menu::popup-application':
        void import('./applicationMenu').then(({ popup }) => popup(this, first as MenuPopupPosition, this.dispatch))
        break
      default: return false
    }
    this.invalidateBar?.()
    return true
  }
}
