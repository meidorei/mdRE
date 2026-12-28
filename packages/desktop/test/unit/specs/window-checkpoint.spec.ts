import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'

const { getSessionActions } = vi.hoisted(() => ({ getSessionActions: vi.fn() }))
vi.mock('@/store/editor', () => ({ getSessionActions }))
import { requestWindowCheckpoint, scheduleWindowCheckpoint, watchCheckpointTabs } from '@/store/checkpoint'
import { createDocumentState } from '@/store/help'

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.clearAllMocks()
})

it('queues persistence through the session owner without starting a second timer', () => {
  vi.useFakeTimers()
  const queue = vi.fn()
  getSessionActions.mockReturnValue({ scheduleCheckpoint: queue, checkpoint: vi.fn() })
  scheduleWindowCheckpoint()
  scheduleWindowCheckpoint()
  expect(queue).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('awaits an immediate checkpoint through the same owner', async() => {
  const result = { status: 'persisted' }
  const checkpoint = vi.fn(async() => result)
  getSessionActions.mockReturnValue({ checkpoint, scheduleCheckpoint: vi.fn() })
  expect(await requestWindowCheckpoint('close-transaction')).toBe(result)
  expect(checkpoint).toHaveBeenCalledExactlyOnceWith('close-transaction')
})

it('does not write state before a session exists', async() => {
  getSessionActions.mockReturnValue(null)
  scheduleWindowCheckpoint()
  expect(await requestWindowCheckpoint()).toBe(false)
})

it('observes edits and nested format changes without reading other tabs on a keystroke', async() => {
  const other = createDocumentState({}, 'other')
  const readOther = vi.fn(() => 'untouched')
  Object.defineProperty(other, 'markdown', { get: readOther })
  const tabs = reactive([createDocumentState({}, 'active'), other])
  const schedule = vi.fn()
  const stop = watchCheckpointTabs(() => tabs, schedule)
  try {
    expect(schedule).not.toHaveBeenCalled()
    expect(readOther).toHaveBeenCalled()
    readOther.mockClear()
    tabs[0].markdown = '末次输入'
    await nextTick()
    expect(schedule).toHaveBeenCalledTimes(1)
    expect(readOther).not.toHaveBeenCalled()
    tabs[1].encoding.isBom = true
    await nextTick()
    tabs[1].lineEnding = 'crlf'
    await nextTick()
    tabs[0].readOnly = true
    await nextTick()
    expect(schedule).toHaveBeenCalledTimes(4)
    readOther.mockClear()
    tabs.reverse()
    await nextTick()
    expect(schedule).toHaveBeenCalledTimes(5)
    expect(readOther).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})

it('tracks reordered and replaced tabs and releases watchers on removal and shutdown', async() => {
  const tabs = reactive([createDocumentState({}, 'one'), createDocumentState({}, 'two')])
  const schedule = vi.fn()
  const stop = watchCheckpointTabs(() => tabs, schedule)
  tabs.reverse()
  await nextTick()
  const replaced = tabs[0]
  tabs[0] = createDocumentState({}, replaced.id)
  await nextTick()
  const [removed] = tabs.splice(1, 1)
  await nextTick()
  expect(schedule).toHaveBeenCalledTimes(3)
  schedule.mockClear()
  replaced.markdown = 'stale'
  removed.markdown = 'closed'
  await nextTick()
  expect(schedule).not.toHaveBeenCalled()
  tabs[0].markdown = 'current'
  await nextTick()
  expect(schedule).toHaveBeenCalledTimes(1)
  stop()
  tabs[0].markdown = 'disposed'
  tabs.push(createDocumentState({}, 'new'))
  await nextTick()
  expect(schedule).toHaveBeenCalledTimes(1)
})
