import pathe from 'pathe'
import { createPlatformPath } from 'common/filesystem/platformPath'
import type { BootInfo, ClipboardImageWriteOptions, SaveDialogRequest } from '@shared/types/ipc'

type DesktopBridge = Pick<Window,
  'electron' | 'process' | 'rgPath' | 'fileUtils' | 'path' | 'commandExists' |
  'i18nUtils' | 'ripgrep' | 'uploader' | 'fonts' | 'diagram'
>

// Build exactly the same renderer API for the sandboxed preload and the Windows webview.
// All privileged operations stay behind the typed transport supplied by the host.
export const createDesktopBridge = (
  bootInfo: BootInfo | undefined,
  platform: NodeJS.Platform,
  ipcWrapper: ElectronIpcRenderer,
  webFrame: ElectronWebFrameAPI,
  webUtils: ElectronWebUtilsAPI
): DesktopBridge => {
  const { invoke, send } = ipcWrapper
  const shellAPI = {
    openExternal: (url: string) => invoke('mt::shell::open-external', url),
    showItemInFolder: (fullPath: string) => send('mt::shell::show-item', fullPath),
    openPath: (fullPath: string) => invoke('mt::shell::open-path', fullPath)
  }

  const clipboardAPI = {
    writeText: (text: string) => invoke('mt::clipboard::write-text', text),
    readText: () => invoke('mt::clipboard::read-text'),
    guessFilePath: () => invoke('mt::clipboard::guess-file-path'),
    writeImage: (
      png: Uint8Array,
      options?: ClipboardImageWriteOptions
    ) => invoke('mt::clipboard::write-image', png, options),
    beginImageCopy: (marker?: string) => invoke('mt::clipboard::begin-image-copy', marker),
    cancelImageCopy: (ticket: number) => invoke('mt::clipboard::cancel-image-copy', ticket),
    readImageSource: (src: string) => invoke('mt::clipboard::read-image-source', src)
  }

  const windowControlAPI = {
    minimize: () => send('mt::win::minimize'),
    maximize: () => send('mt::win::maximize'),
    unmaximize: () => send('mt::win::unmaximize'),
    toggleMaximize: () => send('mt::win::toggle-maximize'),
    close: () => send('mt::win::close'),
    setFullScreen: (flag: boolean) => send('mt::win::set-fullscreen', flag),
    toggleFullScreen: () => send('mt::win::toggle-fullscreen'),
    isMaximized: () => invoke('mt::win::is-maximized'),
    isFullScreen: () => invoke('mt::win::is-fullscreen'),
    popupMenu: (template: unknown, position?: { x: number; y: number }) =>
      send('mt::menu::popup', template as never, position),
    popupApplicationMenu: (position?: { x: number; y: number }) =>
      send('mt::menu::popup-application', position)
  }

  // Keep pure path predicates synchronous for tab matching without filesystem IPC.
  const MARKDOWN_EXTENSIONS = [
    'markdown',
    'mdown',
    'mkdn',
    'md',
    'mkd',
    'mdwn',
    'mdtxt',
    'mdtext',
    'mdx',
    'text',
    'txt'
  ] as const

  const hasMarkdownExtension = (filename: string): boolean => {
    if (!filename || typeof filename !== 'string') return false
    return MARKDOWN_EXTENSIONS.some((ext) => filename.toLowerCase().endsWith(`.${ext}`))
  }

  const isChildOfDirectory = (dir: string, child: string): boolean => {
    if (!dir || !child) return false
    const relative = pathe.relative(dir, child)
    return !!relative && relative !== '..' && !relative.startsWith('../') && !pathe.isAbsolute(relative)
  }

  const isSamePathSync = (pathA: string, pathB: string, isNormalized: boolean = false): boolean => {
    if (!pathA || !pathB) return false
    const a = isNormalized ? pathA : pathe.normalize(pathA)
    const b = isNormalized ? pathB : pathe.normalize(pathB)
    if (a.length !== b.length) return false
    if (a === b) return true
    if (a.toLowerCase() === b.toLowerCase()) {
      // Case-insensitive filesystem fallback — block briefly on a sync IPC
      // because callers (tab matching) need a boolean answer right now.
      try {
        return ipcWrapper.sendSync('mt::paths::is-same-sync', a, b)
      } catch {
        return false
      }
    }
    return false
  }

  const fileUtilsAPI = {
    isFile: (p: string) => invoke('mt::fs::is-file', p),
    isDirectory: (p: string) => invoke('mt::fs::is-directory', p),
    emptyDir: (p: string) => invoke('mt::fs::empty-dir', p),
    copy: (src: string, dest: string) => invoke('mt::fs::copy', src, dest),
    copyWithContentHash: (src: string, outputDir: string) =>
      invoke('mt::fs::copy-with-content-hash', src, outputDir),
    ensureDir: (p: string) => invoke('mt::fs::ensure-dir', p),
    outputFile: (p: string, data: string | Uint8Array) => invoke('mt::fs::output-file', p, data),
    move: (src: string, dest: string) => invoke('mt::fs::move', src, dest),
    stat: (p: string) => invoke('mt::fs::stat', p),
    writeFile: (p: string, data: string | Uint8Array) => invoke('mt::fs::write-file', p, data),
    readFile: (p: string, encoding?: string) => invoke('mt::fs::read-file', p, encoding),
    pathExists: (p: string) => invoke('mt::fs::path-exists', p),
    unlink: (p: string) => invoke('mt::fs::unlink', p),
    readdir: (p: string) => invoke('mt::fs::readdir', p),
    isExecutable: (p: string) => invoke('mt::fs::is-executable', p),
    isChildOfDirectory,
    hasMarkdownExtension,
    isSamePathSync,
    // isImageFile needs an fs.statSync; keep it async via IPC.
    isImageFile: (p: string) => invoke('mt::paths::is-image', p),
    MARKDOWN_INCLUSIONS: bootInfo?.MARKDOWN_INCLUSIONS || []
  }

  const commandAPI = {
    exists: (name: string) => invoke('mt::cmd::exists', name)
  }

  const i18nAPI = {
    loadTranslations: (language: string) => invoke('mt::i18n::load', language)
  }

  type RipgrepHandler = (payload: unknown) => void
  const ripgrepAPI = {
    start: (req: unknown) => invoke('mt::rg::start', req),
    cancel: (searchId: string) => send('mt::rg::cancel', searchId),
    onMatch: (handler: RipgrepHandler) => {
      return ipcWrapper.on('mt::rg::match', (_event, payload) => handler(payload))
    },
    onProgress: (handler: RipgrepHandler) => {
      return ipcWrapper.on('mt::rg::progress', (_event, payload) => handler(payload))
    },
    onDone: (handler: RipgrepHandler) => {
      return ipcWrapper.on('mt::rg::done', (_event, payload) => handler(payload))
    },
    onError: (handler: RipgrepHandler) => {
      return ipcWrapper.on('mt::rg::error', (_event, payload) => handler(payload))
    },
    onCancelled: (handler: RipgrepHandler) => {
      return ipcWrapper.on('mt::rg::cancelled', (_event, payload) => handler(payload))
    }
  }

  const uploaderAPI = {
    uploadImage: (req: unknown) => invoke('mt::uploader::upload', req)
  }

  const fontsAPI = {
    list: () => invoke('mt::fonts::list')
  }

  const dialogAPI = {
    showSave: (request: SaveDialogRequest) => invoke('mt::dialog::show-save', request)
  }

  const diagramAPI = {
    fetchPlantuml: (server: string, encoded: string, format: 'svg' | 'png') =>
      invoke('mt::diagram::fetch-plantuml', server, encoded, format)
  }

  const electronAPI = {
    ipcRenderer: ipcWrapper,
    shell: shellAPI,
    clipboard: clipboardAPI,
    fetchLinkHtml: (url: string) => invoke('mt::link::fetch-html', url),
    webFrame,
    webUtils,
    process: {
      platform,
      arch: bootInfo?.arch,
      versions: bootInfo?.versions || {},
      env: bootInfo?.env || {},
      resourcesPath: bootInfo?.paths?.resources,
      cwd: bootInfo?.paths?.cwd
    },
    paths: bootInfo?.paths || {},
    windowControl: windowControlAPI,
    dialog: dialogAPI
  }

  // The sandboxed renderer cannot load node's `path`, so the bridge supplies a
  // platform-correct one (POSIX-only `pathe` would make the renderer build `/`
  // paths while the watcher/main/OS use `\` on Windows, #5683).
  // `pathe.posix` / `pathe.win32` stay unexposed: each self-references
  // (`pathe.posix.posix === pathe.posix`), which breaks `contextBridge` cloning.
  const pathAPI = createPlatformPath(platform === 'win32')

  // Shared keyboard helpers and bundled packages read `process.platform` at module
  // load time. Expose a minimal browser-safe `process` global so those imports
  // don't throw before the Vue app can mount.
  const processShim = {
    platform,
    arch: bootInfo?.arch,
    versions: bootInfo?.versions || {},
    env: bootInfo?.env || {},
    resourcesPath: bootInfo?.paths?.resources,
    cwd: () => bootInfo?.paths?.cwd,
    nextTick: (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
      Promise.resolve().then(() => fn(...args))
  }

  return {
    electron: electronAPI,
    process: processShim,
    rgPath: bootInfo?.paths?.ripgrepBinary || '',
    fileUtils: fileUtilsAPI,
    path: pathAPI,
    commandExists: commandAPI,
    i18nUtils: i18nAPI,
    ripgrep: ripgrepAPI,
    uploader: uploaderAPI,
    fonts: fontsAPI,
    diagram: diagramAPI
  }
}
