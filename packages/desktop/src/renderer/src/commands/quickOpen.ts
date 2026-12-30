import bus from '../bus'
import { delay } from '@/util'
import FileSearcher from '@/node/fileSearcher'
import type { EditorState } from '@/store/editor'
import getCommandDescriptionById from './descriptions'
import notice from '@/services/notification'
import { t } from '../i18n'
import type { RecentDocument } from '@shared/types/ipc'

const SPECIAL_CHARS = /[.*+?^${}()|[\]\\/]/g
const PATH_SEPARATOR = /[\\/]/
const WORKSPACE_SEARCH_DELAY_MS = 100

interface QuickOpenSubcommand {
  id: string
  description?: string
  title?: string
  group?: string
  removable?: boolean
}

interface FolderState {
  projectTree: { pathname: string } | null
  availableRoots?: { pathname: string }[]
  FILE_LABEL?: (pathname: string) => string
}
type RootState = { editor: EditorState; project: FolderState; [key: string]: unknown }

type CancelFn = (() => void) | null

class QuickOpenCommand {
  id: string
  description: string
  placeholder: string
  shortcut: string | null
  noResultsText: string
  subcommands: QuickOpenSubcommand[]
  subcommandSelectedIndex: number
  private _editorState: EditorState
  private _folderState: FolderState
  private _directorySearcher: FileSearcher
  private _cancelFn: CancelFn
  private _sequence = 0
  private _recentDocuments: RecentDocument[] = []
  private _recentPaths = new Set<string>()

  constructor(rootState: RootState) {
    this.id = 'file.quick-open'
    this.description = getCommandDescriptionById('file.quick-open')
    this.placeholder = t('commandPalette.placeholders.searchFileToOpen')
    this.shortcut = null
    this.noResultsText = t('commandPalette.noRecentFiles')

    this.subcommands = []
    this.subcommandSelectedIndex = -1

    this._editorState = rootState.editor
    this._folderState = rootState.project

    this._directorySearcher = new FileSearcher()
    this._cancelFn = null
  }

  search = async(query: string, local = this.searchLocal(query)): Promise<QuickOpenSubcommand[]> => {
    const sequence = ++this._sequence
    this._cancelFn?.()
    this._cancelFn = null
    if (!query || !this._roots().length) return local
    const timeout = delay(WORKSPACE_SEARCH_DELAY_MS)
    this._cancelFn = () => timeout.cancel()
    await timeout
    if (sequence !== this._sequence) throw new Error('')
    const result = await this._searchWorkspace(query, local)
    if (sequence !== this._sequence) throw new Error('')
    // A recent entry may have been removed while its workspace was being searched.
    return result.filter(item => !item.removable || this._recentPaths.has(item.id))
  }

  run = async(): Promise<void> => {
    const { _editorState } = this
    this.noResultsText = t('commandPalette.noRecentFiles')
    this._recentDocuments = await this._getRecentDocuments()
    this._recentPaths = new Set(this._recentDocuments.map((document) => document.pathname))

    if (
      !this._roots().length &&
      _editorState.tabs.length === 0 &&
      this._recentDocuments.length === 0
    ) {
      throw new Error(null as unknown as string)
    }

    this.subcommands = this._buildSubcommands()
  }

  execute = async(): Promise<void> => {
    // Timeout to hide the command palette and then show again to prevent issues.
    await delay(100)
    bus.emit('show-command-palette', this)
  }

  executeSubcommand = async(id: string): Promise<void> => {
    const { windowId } = window.marktext!.env!
    window.electron.ipcRenderer.send('mt::open-file-by-window-id', windowId, id)
  }

  removeItem = (id: string): void => {
    this.subcommands = this.subcommands.filter((item) => item.id !== id)
    this._recentDocuments = this._recentDocuments.filter((document) => document.pathname !== id)
    this._recentPaths.delete(id)
    window.electron.ipcRenderer.send('mt::remove-recently-used-document', id)
  }

  unload = (): void => {
    this._sequence++
    this._cancelFn?.()
    this._cancelFn = null
    this.subcommands = []
    this._recentDocuments = []
    this._recentPaths.clear()
  }

  _roots = (): string[] => this._folderState.availableRoots?.map(root => root.pathname)
    ?? (this._folderState.projectTree ? [this._folderState.projectTree.pathname] : [])

  private _getRecentDocuments = async(): Promise<RecentDocument[]> => {
    try {
      const documents = await window.electron.ipcRenderer.invoke('mt::get-recently-used-documents')
      return documents.filter((document) => !document.isDirectory)
    } catch {
      return []
    }
  }

  private _buildSubcommands = (): QuickOpenSubcommand[] => {
    const group = t('commandPalette.recentlyOpened')
    const items: QuickOpenSubcommand[] = []
    const seen = new Set<string>()

    const push = (pathname: string, removable: boolean): void => {
      if (!pathname || seen.has(pathname)) return
      seen.add(pathname)
      items.push({
        id: pathname,
        group,
        ...(removable ? { removable: true } : {}),
        ...this._getPath(pathname)
      })
    }

    this._recentDocuments.forEach((document) => push(document.pathname, true))
    this._editorState.tabs.forEach((tab) => {
      if (tab.pathname) push(tab.pathname, this._recentPaths.has(tab.pathname))
    })

    return items
  }

  searchLocal = (query: string): QuickOpenSubcommand[] => {
    if (!query) return this.subcommands.map(item => ({ ...item, ...this._getPath(item.id) }))
    const { _editorState } = this
    const recentGroup = t('commandPalette.recentlyOpened')
    const re = this._createRegex(query)
    const matchPath = PATH_SEPARATOR.test(query)
    const items: QuickOpenSubcommand[] = []
    const seen = new Set<string>()
    const pathMatches: Array<{ pathname: string; removable: boolean }> = []

    const push = (pathname: string, group: string, removable: boolean): void => {
      if (!pathname || seen.has(pathname)) return
      seen.add(pathname)
      items.push({
        id: pathname,
        group,
        ...(removable ? { removable: true } : {}),
        ...this._getPath(pathname)
      })
    }

    const addRecentMatch = (pathname: string, removable: boolean): void => {
      if (matchPath) {
        if (re.test(pathname)) push(pathname, recentGroup, removable)
      } else if (re.test(window.path.basename(pathname))) {
        push(pathname, recentGroup, removable)
      } else if (re.test(pathname)) {
        pathMatches.push({ pathname, removable })
      }
    }

    for (const document of this._recentDocuments) addRecentMatch(document.pathname, true)

    for (const tab of _editorState.tabs) {
      if (tab.pathname) addRecentMatch(tab.pathname, this._recentPaths.has(tab.pathname))
    }

    pathMatches.forEach(({ pathname, removable }) => push(pathname, recentGroup, removable))
    return items
  }

  private _searchWorkspace = (query: string, local: QuickOpenSubcommand[]): Promise<QuickOpenSubcommand[]> => {
    this._cancelFn = null
    const sequence = this._sequence
    const rootPaths = this._roots()
    if (!rootPaths.length) return Promise.resolve(local)
    const fileGroup = t('commandPalette.fileResults')
    // Keep the visible local list separate from the incoming batches.
    const items = [...local]
    const seen = new Set(local.map(item => item.id))

    // Keep the original search handle. Chaining then/catch creates a plain
    // Promise without cancel(), so stale queries would keep scanning the tree.
    let canceled = false
    const limit = 30
    const running = this._directorySearcher.search(rootPaths, '', {
      didMatch: (result: unknown) => {
        if (canceled || sequence !== this._sequence) return
        if (typeof result !== 'string' || !result || seen.has(result)) return
        seen.add(result)
        items.push({ id: result, group: fileGroup, ...this._getPath(result) })
      },
      didSearchPaths: (count: unknown) => {
        if (sequence !== this._sequence || canceled || typeof count !== 'number' || count <= limit) return
        canceled = true
        notice.notify({ title: this.description, type: 'info', message: t('search.searchLimited', { count: limit }) })
        running.cancel()
      },
      // The extra path distinguishes an exact fit from truncated results.
      stopAfterPaths: limit + 1,
      inclusions: this._getInclusions(query)
    })
    this._cancelFn = () => {
      if (canceled) return
      canceled = true
      running.cancel()
    }

    return running.then(() => items, (error: unknown) => {
      if (sequence !== this._sequence) throw new Error('')
      if (!items.length) throw error
      notice.notify({ title: this.description, type: 'warning', message: t('sideBar.search.partialSearch') })
      return items
    }).finally(() => {
      if (sequence === this._sequence) this._cancelFn = null
    })
  }

  private _createRegex = (query: string): RegExp =>
    new RegExp(
      query.replace(SPECIAL_CHARS, (p) => {
        if (p === '*') return '.*'
        if (window.path.sep === '\\' && PATH_SEPARATOR.test(p)) return '[/\\\\]'
        return `\\${p}`
      }),
      'i'
    )

  _getInclusions = (query: string): string[] => {
    // Both hosts normalize backslashes to slashes before passing globs to rg.
    // Quote filename punctuation with character classes so [01] stays literal.
    const pattern = '*' + query.replace(/[[\]{}]/g, '[$&]')
    if (window.fileUtils.hasMarkdownExtension(query)) return [pattern]

    // 'foo.m' can occur in the stem (foo.m2.md) or across the final dot (foo.md).
    const dot = query.lastIndexOf('.')
    const suffix = dot < 0 ? '' : query.slice(dot).toLowerCase()
    const inclusions: string[] = []
    for (const glob of window.fileUtils.MARKDOWN_INCLUSIONS) {
      inclusions.push(pattern + glob)
      if (suffix && glob.startsWith('*' + suffix)) inclusions.push(pattern + glob.slice(suffix.length + 1))
    }
    return inclusions
  }

  _getPath = (pathname: string): { title?: string; description: string } => {
    if (this._folderState.FILE_LABEL) return { description: this._folderState.FILE_LABEL(pathname), title: pathname }
    const rootPath = this._folderState.projectTree?.pathname
    if (!rootPath || !window.fileUtils.isChildOfDirectory(rootPath, pathname)) {
      return { title: pathname, description: pathname }
    }

    const p = window.path.relative(rootPath, pathname)
    const item: { title?: string; description: string } = { description: p }
    if (p.length > 50) {
      item.title = p
    }
    return item
  }
}

export default QuickOpenCommand
