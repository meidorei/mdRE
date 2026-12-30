import { expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { PersistResult, WindowCheckpointRequest } from '@shared/types/applicationState'
import { dirtyRecord, windowSnapshot } from '../fixtures/startupState'

const ipc = vi.hoisted(() => {
  const ipcRenderer = { send: vi.fn(), on: vi.fn(), invoke: vi.fn() }
  Object.assign(window, {
    electron: { process: { platform: 'win32', env: {} }, ipcRenderer },
    path: { sep: '/', dirname: (path: string) => path }
  })
  return ipcRenderer
})
vi.mock('@/services/notification', () => ({ default: { notify: vi.fn() } }))

import bus from '@/bus'
import { desktopEvents } from '@/host/transport'
import { documentViewChanged } from '@/services/documentViewState'
import notice from '@/services/notification'
import { startWindowSession } from '@/services/windowSession'
import { requestWindowCheckpoint } from '@/store/checkpoint'
import { useEditorStore } from '@/store/editor'

const openSession = async() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  const events = desktopEvents()
  ipc.on.mockImplementation((channel, listener) => events.subscribe(channel, listener, false))
  const snapshot = windowSnapshot()
  const first = dirtyRecord(snapshot.id, 'first draft')
  const second = dirtyRecord(snapshot.id, 'second draft')
  snapshot.documents = [first.document, second.document]
  snapshot.activeDocumentId = first.documentId
  ipc.invoke.mockResolvedValueOnce({
    context: { contextToken: 'context' }, preferences: { autoSave: false }, snapshot,
    documentContents: [second, first],
    documentStatuses: [{ documentId: second.documentId, diskMissing: true, diskConflict: false }]
  }).mockResolvedValueOnce({ status: 'persisted', receipt: { metadataRevision: 1 } })
  const dispose = await startWindowSession()
  return { events, dispose, store: useEditorStore(), first, second }
}

it('keeps edits made during a pending close checkpoint when another tab closes first', async() => {
  const { events, dispose, store, first, second } = await openSession()
  const erase = () => {
    bus.off('flush-active-editor', erase)
    store.LISTEN_FOR_CONTENT_CHANGE({ id: first.documentId, markdown: '' })
  }
  try {
    expect(store.tabs.map((tab) => tab.markdown)).toEqual(['first draft', 'second draft'])
    expect(store.tabs[1].diskMissing).toBe(true)
    bus.on('flush-active-editor', erase)
    store.UPDATE_CURRENT_FILE(store.tabs[1])
    expect(store.tabs[0].markdown).toBe('')

    let acknowledge: (result: PersistResult) => void = () => {}
    const pending = new Promise<PersistResult>((resolve) => { acknowledge = resolve })
    const sent = new Promise<WindowCheckpointRequest>((resolve) => {
      ipc.invoke.mockImplementationOnce((_channel, request) => {
        resolve(request)
        return pending
      })
    })
    const close = requestWindowCheckpoint('close')
    const request = await sent
    expect(request.closeTransactionId).toBe('close')
    expect(request.activeDocumentId).toBe(second.documentId)
    expect(request.dirtyContents).toEqual([
      { documentId: first.documentId, contentRevision: 2, markdown: '' }
    ])

    events.dispatch({ channel: 'mt::state::documents-ended', args: [[second.documentId]] })
    events.dispatch({ channel: 'mt::state::watch-close', args: ['native-close'] })
    store.LISTEN_FOR_CONTENT_CHANGE({ id: first.documentId, markdown: 'newer draft' })
    await nextTick()
    expect(ipc.send).toHaveBeenCalledWith('mt::state::cancel-close', 'native-close')
    acknowledge({
      status: 'persisted',
      receipt: {
        metadataRevision: 2,
        documents: [second.document, { ...first.document, content: { kind: 'empty' } }]
      }
    })
    await close
    expect(store.tabs).toHaveLength(1)
    expect(store.currentFile).toMatchObject({
      id: first.documentId, markdown: 'newer draft', isSaved: false
    })
    ipc.invoke.mockResolvedValueOnce({ status: 'persisted', receipt: { metadataRevision: 3 } })
    await requestWindowCheckpoint()
    expect(ipc.invoke).toHaveBeenLastCalledWith('mt::state::checkpoint', expect.objectContaining({
      sequence: 3, closeTransactionId: null,
      dirtyContents: [{ documentId: first.documentId, contentRevision: 3, markdown: 'newer draft' }]
    }))
  } finally {
    bus.off('flush-active-editor', erase)
    dispose()
  }
})

it.each(['edit', 'resume', 'dispose'])('keeps view checkpoints out of the native close write until %s', async(action) => {
  vi.useFakeTimers()
  const { events, dispose, store, first } = await openSession()
  let disposed = false
  try {
    events.dispatch({ channel: 'mt::state::watch-close', args: ['closing'] })
    ipc.invoke.mockResolvedValueOnce({ status: 'persisted', receipt: { metadataRevision: 2 } })
    await requestWindowCheckpoint('final')
    expect(ipc.invoke).toHaveBeenLastCalledWith('mt::state::checkpoint', expect.objectContaining({
      sequence: 2, closeTransactionId: 'final'
    }))
    const calls = ipc.invoke.mock.calls.length
    ipc.invoke.mockResolvedValue({ status: 'persisted', receipt: { metadataRevision: 3 } })

    // Allow the full debounce to expire while the host holds the session lock.
    documentViewChanged()
    await vi.advanceTimersByTimeAsync(500)
    expect(ipc.invoke).toHaveBeenCalledTimes(calls)
    expect(ipc.send).not.toHaveBeenCalledWith('mt::state::cancel-close', 'closing')

    if (action === 'edit') {
      store.LISTEN_FOR_CONTENT_CHANGE({ id: first.documentId, markdown: 'incoming text' })
      await nextTick()
      expect(ipc.send).toHaveBeenCalledWith('mt::state::cancel-close', 'closing')
    } else if (action === 'resume') {
      events.dispatch({ channel: 'mt::state::watch-close', args: [null] })
    } else {
      dispose()
      disposed = true
    }
    await vi.advanceTimersByTimeAsync(500)
    if (disposed) {
      expect(ipc.invoke).toHaveBeenCalledTimes(calls)
      return
    }
    expect(ipc.invoke).toHaveBeenCalledTimes(calls + 1)
    expect(ipc.invoke).toHaveBeenLastCalledWith('mt::state::checkpoint', expect.objectContaining({
      sequence: 3, closeTransactionId: null,
      dirtyContents: action === 'edit'
        ? [{ documentId: first.documentId, contentRevision: 2, markdown: 'incoming text' }]
        : []
    }))
  } finally {
    if (!disposed) dispose()
    vi.useRealTimers()
  }
})

it('acknowledges only the disk versions sent with a successful checkpoint', async() => {
  const { dispose, store } = await openSession()
  const [one, two] = store.tabs
  const original = 'a'.repeat(64)
  const newer = 'b'.repeat(64)
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    one.acceptedDiskSha256 = original
    two.acceptedDiskSha256 = original
    const failure = { status: 'failed', reason: 'storage-unavailable' }
    ipc.invoke.mockResolvedValueOnce(failure)
    expect(await requestWindowCheckpoint()).toEqual(failure)
    expect(one.acceptedDiskSha256).toBe(original)
    expect(two.acceptedDiskSha256).toBe(original)

    const pending = vi.fn((_channel: string, request: WindowCheckpointRequest) => {
      expect(request.documents.map(d => d.acceptedDiskSha256)).toEqual([original, original])
      two.acceptedDiskSha256 = newer
      return { status: 'persisted', receipt: { metadataRevision: 2 } }
    })
    ipc.invoke.mockImplementationOnce(pending)
    await requestWindowCheckpoint()
    expect(pending).toHaveBeenCalledOnce()
    expect(one.acceptedDiskSha256).toBeUndefined()
    expect(two.acceptedDiskSha256).toBe(newer)

    ipc.invoke.mockResolvedValueOnce({ status: 'persisted', receipt: { metadataRevision: 3 } })
    await requestWindowCheckpoint()
    expect(ipc.invoke).toHaveBeenLastCalledWith('mt::state::checkpoint', expect.objectContaining({
      documents: [
        expect.objectContaining({ id: one.id, acceptedDiskSha256: undefined }),
        expect.objectContaining({ id: two.id, acceptedDiskSha256: newer })
      ]
    }))
    expect(two.acceptedDiskSha256).toBeUndefined()
  } finally {
    error.mockRestore()
    dispose()
  }
})

it.each([
  { channel: 'mt::set-line-ending', value: 'crlf' },
  { channel: 'mt::set-file-encoding', value: 'utf16le' },
  { channel: 'mt::set-final-newline', value: 1 }
])('cancels native close on $channel but not a view-only update', async({ channel, value }) => {
  const { events, dispose, store, first } = await openSession()
  try {
    store.LISTEN_FOR_SET_LINE_ENDING()
    store.LISTEN_FOR_SET_ENCODING()
    store.LISTEN_FOR_SET_FINAL_NEWLINE()
    events.dispatch({ channel: 'mt::state::watch-close', args: ['native-close'] })
    const file = store.tabs[0]
    file.scrollTop = 180
    file.tocCollapsedKeys = ['heading']
    file.viewState = {
      contentSha256: first.contentSha256, sourceSelection: null, renderedSelection: null,
      renderedScrollTopPx: 180, sourceScrollTopPx: 240, collapsedOutlineKeys: ['heading']
    }
    await nextTick()
    expect(ipc.send).not.toHaveBeenCalledWith('mt::state::cancel-close', 'native-close')

    bus.emit(channel, value)
    await nextTick()
    expect(file.markdown).toBe(first.markdown)
    expect(ipc.send).toHaveBeenCalledWith('mt::state::cancel-close', 'native-close')
  } finally {
    bus.off('mt::set-line-ending')
    bus.off('mt::set-file-encoding')
    bus.off('mt::set-final-newline')
    dispose()
  }
})

it('matches saved options by value and retries a failed format-only draft at the same revision', async() => {
  const { events, dispose, store, first } = await openSession()
  const saved = {
    status: 'saved',
    metadataRevision: 3,
    document: { ...first.document, resource: { kind: 'file', location: { path: '/note.md' } } },
    savedMarkdown: first.markdown,
    savedFormat: {
      trimTrailingNewline: 2, lineEnding: 'lf', adjustLineEndingOnSave: false,
      encoding: { isBom: false, encoding: 'utf8' }
    }
  }
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    ipc.invoke.mockResolvedValueOnce({ status: 'persisted', receipt: { metadataRevision: 2 } })
      .mockResolvedValueOnce(saved)
    await store.FILE_SAVE({ waitForResult: true })
    expect(store.currentFile?.isSaved).toBe(true)
    store.tabs[0].encoding.isBom = true
    store.tabs[0].acceptedDiskSha256 = 'a'.repeat(64)
    events.dispatch({ channel: 'mt::state::document-saved', args: [{ ...saved, metadataRevision: 2 }] })
    expect(store.currentFile?.acceptedDiskSha256).toBe('a'.repeat(64))
    events.dispatch({ channel: 'mt::state::document-saved', args: [saved] })
    expect(store.currentFile?.isSaved).toBe(false)
    expect(store.currentFile?.acceptedDiskSha256).toBeUndefined()

    const failure = { status: 'failed', reason: 'storage-unavailable' }
    ipc.invoke.mockResolvedValueOnce(failure)
    expect(await requestWindowCheckpoint()).toEqual(failure)
    expect(error).toHaveBeenCalledWith('Recovery operation did not complete', expect.any(Error))
    expect(notice.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
    const draft = [{ documentId: first.documentId, contentRevision: 2, markdown: first.markdown }]
    expect(ipc.invoke).toHaveBeenLastCalledWith('mt::state::checkpoint', expect.objectContaining({
      sequence: 3, dirtyContents: draft
    }))
    ipc.invoke.mockResolvedValueOnce({ status: 'persisted', receipt: { metadataRevision: 4 } })
    await requestWindowCheckpoint()
    expect(ipc.invoke).toHaveBeenLastCalledWith('mt::state::checkpoint', expect.objectContaining({
      sequence: 4, dirtyContents: draft
    }))
  } finally {
    error.mockRestore()
    dispose()
  }
})
