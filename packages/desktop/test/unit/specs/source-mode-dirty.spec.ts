import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string }
      electron?: {
        clipboard: { writeText: (s: string) => void }
        ipcRenderer: { send: (...a: unknown[]) => void; on: (...a: unknown[]) => void }
      }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', dirname: (p: string) => p }
  w.window.electron ??= {
    clipboard: { writeText: () => {} },
    ipcRenderer: { send: () => {}, on: () => {} }
  }
})

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn(), name: 'notify' }
}))

import { useEditorStore } from '@/store/editor'

// Source edits can lack a Muya history entry; dirty state follows text changes (#4455).
describe('useEditorStore LISTEN_FOR_CONTENT_CHANGE — source-mode dirty tracking (#4455)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  const makeSavedTab = (store: ReturnType<typeof useEditorStore>) => {
    const tab = {
      id: 'tab-1',
      filename: 'a.md',
      pathname: '/x/a.md',
      markdown: 'hello',
      trimTrailingNewline: 0,
      isSaved: true,
      history: { stack: [{ id: 7 }], lastEditIndex: 0, lastInitIndex: -1 }
    }
    store.tabs = [tab] as unknown as typeof store.tabs
    store.tabIdToIndex = { 'tab-1': 0 }
    return tab
  }

  it('marks the tab unsaved when source-mode content changes (no history in payload)', () => {
    const store = useEditorStore()
    const tab = makeSavedTab(store)

    store.LISTEN_FOR_CONTENT_CHANGE({ id: 'tab-1', markdown: 'hello world' })

    expect(tab.isSaved).toBe(false)
  })

  it('keeps the tab saved when source-mode fires with unchanged content (caret move)', () => {
    const store = useEditorStore()
    const tab = makeSavedTab(store)

    store.LISTEN_FOR_CONTENT_CHANGE({ id: 'tab-1', markdown: 'hello' })

    expect(tab.isSaved).toBe(true)
  })

  it.each([
    ['source', '\n', '\n'],
    ['source', '\n\n', '\n'],
    ['source', '', ''],
    ['rendered', '\n', ''],
    ['history', '\n', '\n'],
    ['history', '  \n\n', '  \n\n']
  ] as const)('distinguishes %s content %j under the single-newline policy', (origin, markdown, expected) => {
    const store = useEditorStore()
    const tab = makeSavedTab(store)
    tab.trimTrailingNewline = 1
    tab.markdown = '\n'
    store.LISTEN_FOR_CONTENT_CHANGE({ id: tab.id, markdown, origin })
    expect(tab.markdown).toBe(expected)
    expect(tab.isSaved).toBe(expected === '\n')
  })

  it.each([
    [0, 'Body\n'],
    [1, 'Body'],
    [1, '\n\n']
  ] as const)('keeps the exact text on a source flush after a reload changed the policy to %i', (policy, markdown) => {
    const store = useEditorStore()
    const tab = makeSavedTab(store)
    tab.trimTrailingNewline = policy
    tab.markdown = markdown
    store.LISTEN_FOR_CONTENT_CHANGE({ id: tab.id, markdown, origin: 'source' })
    expect(tab.markdown).toBe(markdown)
    expect(tab.isSaved).toBe(true)
  })

  it.each([
    [0, '\r\n\n\r', ''],
    [1, '\r\n\n\r', '\n'],
    [1, '\r\n', '\r\n'],
    [2, '\n\n', '\n\n'],
    [3, '\n\n', '\n\n']
  ] as const)('preserves interior blank lines under newline policy %i with suffix %j', (policy, suffix, tail) => {
    const store = useEditorStore()
    const tab = makeSavedTab(store)
    tab.trimTrailingNewline = policy
    const body = '正文\n' + '\r\n'.repeat(5000) + '📝?'
    store.LISTEN_FOR_CONTENT_CHANGE({ id: tab.id, markdown: body + suffix })
    expect(tab.markdown).toBe(body + tail)
    expect(tab.isSaved).toBe(false)
  })

  it('marks changed text dirty even when the history stays on its initial frame', () => {
    const store = useEditorStore()
    const tab = makeSavedTab(store)

    store.LISTEN_FOR_CONTENT_CHANGE({
      id: 'tab-1',
      markdown: 'hello world',
      history: { stack: [{ id: 7 }], lastEditIndex: 0, lastInitIndex: -1 } as never
    })

    expect(tab.isSaved).toBe(false)
  })
})
