import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string }
      fileUtils?: { isSamePathSync: (a: string, b: string) => boolean }
      electron?: { ipcRenderer: { send: (...a: unknown[]) => void; on: Mock } }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', dirname: (p: string) => p }
  w.window.fileUtils ??= { isSamePathSync: (a, b) => a === b }
  w.window.electron ??= { ipcRenderer: { send: () => {}, on: vi.fn() } }
})

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn(), name: 'notify' }
}))
vi.mock('@/store/checkpoint', () => ({ scheduleWindowCheckpoint: vi.fn() }))

import bus from '@/bus'
import { scheduleWindowCheckpoint } from '@/store/checkpoint'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'

describe('useEditorStore LISTEN_FOR_FILE_CHANGE — a file changed on disk', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    ;(window.electron.ipcRenderer.on as Mock).mockReset()
  })

  const makeTab = (store: ReturnType<typeof useEditorStore>, isSaved = true) => {
    const tab = {
      id: 'tab-1',
      filename: 'a.md',
      pathname: '/x/a.md',
      markdown: 'hello',
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: false,
      trimTrailingNewline: 2,
      isSaved,
      scrollTop: 120,
      notifications: [],
      history: { stack: [], index: -1 }
    }
    store.tabs = [tab] as unknown as typeof store.tabs
    store.tabIdToIndex = { 'tab-1': 0 }
    return tab
  }

  const captureHandler = () => {
    const onMock = window.electron.ipcRenderer.on as Mock
    const call = onMock.mock.calls.find((c) => c[0] === 'mt::update-file')!
    return call[1] as (e: unknown, payload: unknown) => void
  }

  const fire = (handler: ReturnType<typeof captureHandler>, markdown: string, fields = {}) =>
    handler(null, {
      type: 'change',
      change: {
        pathname: '/x/a.md',
        data: {
          markdown,
          filename: 'a.md',
          encoding: { encoding: 'utf8', isBom: false },
          lineEnding: 'lf',
          adjustLineEndingOnSave: false,
          trimTrailingNewline: 2,
          isMixedLineEndings: false,
          ...fields
        }
      }
    })

  describe.each([
    {
      channel: 'mt::set-line-ending', current: 'lf', next: 'crlf',
      expected: { lineEnding: 'crlf', adjustLineEndingOnSave: true }
    },
    {
      channel: 'mt::set-file-encoding', current: 'utf8', next: 'utf16le',
      expected: { encoding: { encoding: 'utf16le', isBom: false } }
    },
    {
      channel: 'mt::set-final-newline', current: 2, next: 1,
      expected: { trimTrailingNewline: 1 }
    }
  ])('$channel before the host acknowledges the format', ({ channel, current, next, expected }) => {
    beforeEach(() => {
      const store = useEditorStore()
      makeTab(store)
      store.tabs[0].isPreview = true
      store.currentFile = store.tabs[0]
      store.LISTEN_FOR_SET_LINE_ENDING()
      store.LISTEN_FOR_SET_ENCODING()
      store.LISTEN_FOR_SET_FINAL_NEWLINE()
      store.LISTEN_FOR_FILE_CHANGE()
      return () => {
        bus.off('mt::set-line-ending')
        bus.off('mt::set-file-encoding')
        bus.off('mt::set-final-newline')
      }
    })

    it.each([true, false])('keeps local edits when disk changes immediately (initially saved: %s)', (saved) => {
      const store = useEditorStore()
      if (!saved) store.LISTEN_FOR_CONTENT_CHANGE({ id: 'tab-1', markdown: 'local edit' })
      const local = store.currentFile?.markdown
      const reload = vi.spyOn(store, 'loadChange')
      const notify = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})

      bus.emit(channel, next)
      const savedAfterChange = store.currentFile?.isSaved
      expect(store.currentFile?.isPreview).toBe(false)
      fire(captureHandler(), 'external edit')

      expect(store.currentFile?.markdown).toBe(local)
      expect(savedAfterChange).toBe(false)
      expect(store.currentFile).toMatchObject({ ...expected, isSaved: false, diskConflict: true })
      expect(reload).not.toHaveBeenCalled()
      expect(notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        tabId: 'tab-1', exclusiveType: 'file_changed', showConfirm: true, action: expect.any(Function)
      }))
    })

    it('keeps a saved preview clean when the selected format is unchanged', () => {
      bus.emit(channel, current)
      expect(useEditorStore().currentFile).toMatchObject({ isSaved: true, isPreview: true })
      expect(scheduleWindowCheckpoint).not.toHaveBeenCalled()
    })
  })

  it.each([
    { encoding: { encoding: 'utf8', isBom: true } },
    { lineEnding: 'crlf', adjustLineEndingOnSave: true }
  ])('adopts a disk-only format change without replacing a clean editor (%o)', (format) => {
    const store = useEditorStore()
    makeTab(store)
    store.currentFile = store.tabs[0]
    const history = store.currentFile.history
    const reload = vi.spyOn(store, 'loadChange')
    const hash = 'e'.repeat(64)
    store.LISTEN_FOR_FILE_CHANGE()
    fire(captureHandler(), 'hello', { ...format, rawBaseline: { exists: true, rawSha256: hash } })
    expect(store.currentFile).toMatchObject({
      ...format, markdown: 'hello', isSaved: true, scrollTop: 120, acceptedDiskSha256: hash, notifications: []
    })
    expect(store.currentFile.history).toBe(history)
    expect(reload).not.toHaveBeenCalled()
  })

  it.each(['unlink', 'change'])('revokes pending disk acceptance on a new %s before persistence', type => {
    const store = useEditorStore()
    makeTab(store)
    store.currentFile = store.tabs[0]
    const hash = 'a'.repeat(64)
    store.LISTEN_FOR_FILE_CHANGE()
    const handler = captureHandler()
    fire(handler, 'hello', {
      encoding: { encoding: 'utf8', isBom: true }, rawBaseline: { exists: true, rawSha256: hash }
    })
    expect(store.currentFile.acceptedDiskSha256).toBe(hash)
    store.LISTEN_FOR_CONTENT_CHANGE({ id: 'tab-1', markdown: 'unsaved' })
    if (type === 'unlink') handler(null, { type, change: { pathname: '/x/a.md' } })
    else fire(handler, 'external', { rawBaseline: { exists: true, rawSha256: 'b'.repeat(64) } })
    expect(store.currentFile.acceptedDiskSha256).toBeUndefined()
    expect(store.currentFile).toMatchObject({ markdown: 'unsaved', isSaved: false })
    if (type === 'change') {
      store.currentFile.notifications[0].action?.(true)
      expect(store.currentFile.acceptedDiskSha256).toBe('b'.repeat(64))
    }
  })

  it('asks before overwriting unsaved formatting even if the normalized text is identical', () => {
    const store = useEditorStore()
    makeTab(store)
    store.currentFile = store.tabs[0]
    store.LISTEN_FOR_FILE_CHANGE()
    store.SET_LINE_ENDING('crlf')
    fire(captureHandler(), 'hello', { encoding: { encoding: 'utf8', isBom: true } })
    expect(store.currentFile).toMatchObject({
      markdown: 'hello', isSaved: false, diskConflict: true, lineEnding: 'crlf',
      encoding: { encoding: 'utf8', isBom: false },
      notifications: [{ exclusiveType: 'file_changed', showConfirm: true }]
    })
    store.currentFile.notifications[0].action?.(true)
    expect(store.currentFile).toMatchObject({
      markdown: 'hello', isSaved: true, diskConflict: false, lineEnding: 'lf',
      encoding: { encoding: 'utf8', isBom: true }, notifications: []
    })
  })

  it('does not infer a new format from incomplete watcher data', () => {
    const store = useEditorStore()
    const tab = makeTab(store)
    store.LISTEN_FOR_FILE_CHANGE()
    fire(captureHandler(), 'hello', { lineEnding: 'crlf', encoding: undefined })
    expect(tab).toMatchObject({ isSaved: true, lineEnding: 'lf', notifications: [] })
  })

  // #1861: a watcher 'change' event fires even when only the file's mtime
  // changed (e.g. a git checkout that left the content byte-identical).
  it('ignores a change whose content matches the tab', () => {
    const store = useEditorStore()
    const tab = makeTab(store)
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'hello')

    expect(notifySpy).not.toHaveBeenCalled()
    expect(tab.isSaved).toBe(true)
  })

  // #3652: MarkText as a preview window beside another editor. Reloading a tab
  // the user never touched discards nothing, so it must not depend on autoSave,
  // which writes in the opposite direction and would overwrite the other editor.
  it('reloads a tab without unsaved edits silently, with autoSave off', () => {
    const store = useEditorStore()
    usePreferencesStore().autoSave = false
    const tab = makeTab(store)
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'hello world')

    expect(tab.markdown).toBe('hello world')
    expect(tab.isSaved).toBe(true)
    expect(notifySpy).not.toHaveBeenCalled()
  })

  it('asks first when the tab has unsaved edits', () => {
    const store = useEditorStore()
    const tab = makeTab(store, false)
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'hello world')

    expect(tab.markdown).toBe('hello')
    expect(notifySpy).toHaveBeenCalledTimes(1)
  })

  it('commits a pending active edit before deciding whether to reload an external change', () => {
    const store = useEditorStore()
    makeTab(store)
    store.currentFile = store.tabs[0]
    const reload = vi.spyOn(store, 'loadChange')
    const notify = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    const flush = vi.fn(() => {
      store.LISTEN_FOR_CONTENT_CHANGE({ id: 'tab-1', markdown: 'pending local text' })
    })
    store.LISTEN_FOR_FILE_CHANGE()
    bus.on('flush-active-editor', flush)
    try {
      fire(captureHandler(), 'external edit')
      expect(flush).toHaveBeenCalledTimes(1)
      expect(reload).not.toHaveBeenCalled()
      expect(store.currentFile).toMatchObject({
        markdown: 'pending local text', isSaved: false, diskConflict: true
      })
      expect(notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        tabId: 'tab-1', exclusiveType: 'file_changed', showConfirm: true
      }))
    } finally {
      bus.off('flush-active-editor', flush)
    }
  })

  it('still asks when the tab has unsaved edits and autoSave is on', () => {
    const store = useEditorStore()
    usePreferencesStore().autoSave = true
    const tab = makeTab(store, false)
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'hello world')

    expect(tab.markdown).toBe('hello')
    expect(notifySpy).toHaveBeenCalledTimes(1)
  })
})
