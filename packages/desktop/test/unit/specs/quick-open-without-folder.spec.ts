import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { fileSearchMock, notify } = vi.hoisted(() => ({ fileSearchMock: vi.fn(), notify: vi.fn() }))
vi.mock('@/services/notification', () => ({ default: { notify } }))

vi.mock('@/node/fileSearcher', () => ({
  default: class {
    search = fileSearchMock
  }
}))

import QuickOpenCommand from '@/commands/quickOpen'
import { setLanguage } from '@/i18n'

const RECENT = '/home/user/notes/todo.md'
const TAB = '/home/user/notes/open-tab.md'
const FOLDER = '/home/user/notes'

const pendingSearch = () => {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

const makeCommand = (
  options: {
    tabs?: string[]
    projectTree?: { pathname: string } | null
  } = {}
) =>
  new QuickOpenCommand({
    editor: { tabs: (options.tabs ?? []).map((pathname) => ({ pathname })) },
    project: { projectTree: options.projectTree ?? null }
  } as unknown as ConstructorParameters<typeof QuickOpenCommand>[0])

describe('QuickOpenCommand recent files', () => {
  let recentDocuments: { pathname: string; isDirectory: boolean }[]

  beforeEach(async() => {
    await setLanguage('en')
    recentDocuments = []
    Object.assign(window, {
      electron: {
        ipcRenderer: {
          invoke: vi.fn(async() => recentDocuments),
          send: vi.fn()
        }
      },
      fileUtils: {
        isChildOfDirectory: (dir: string, child: string) =>
          path.posix.relative(dir, child).startsWith('..') === false,
        hasMarkdownExtension: (p: string) => p.endsWith('.md'),
        MARKDOWN_INCLUSIONS: ['*.md']
      },
      path: {
        basename: path.posix.basename,
        dirname: path.posix.dirname,
        relative: path.posix.relative
      }
    })
    fileSearchMock.mockReset()
    notify.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('lists recently opened files instead of only open tabs', async() => {
    recentDocuments = [{ pathname: RECENT, isDirectory: false }]
    const command = makeCommand()

    await expect(command.run()).resolves.toBeUndefined()

    expect(command.subcommands).toEqual([
      {
        id: RECENT,
        group: 'recently opened',
        removable: true,
        title: RECENT,
        description: RECENT
      }
    ])
  })

  it('keeps open tabs that are missing from the recent list', async() => {
    const command = makeCommand({ tabs: [TAB] })

    await command.run()

    expect(command.subcommands).toEqual([
      {
        id: TAB,
        group: 'recently opened',
        title: TAB,
        description: TAB
      }
    ])
  })

  it('ignores folders in the quick open file list', async() => {
    recentDocuments = [
      { pathname: FOLDER, isDirectory: true },
      { pathname: RECENT, isDirectory: false }
    ]
    const command = makeCommand()

    await command.run()

    expect(command.subcommands.map((item) => item.id)).toEqual([RECENT])
  })

  it('shows recent files relative to the opened folder', async() => {
    recentDocuments = [{ pathname: RECENT, isDirectory: false }]
    const command = makeCommand({ projectTree: { pathname: '/home/user' } })

    await command.run()

    expect(command.subcommands).toEqual([
      {
        id: RECENT,
        group: 'recently opened',
        removable: true,
        description: 'notes/todo.md'
      }
    ])
  })

  it('still refuses to open when there is nothing to list', async() => {
    const command = makeCommand()

    await expect(command.run()).rejects.toBeInstanceOf(Error)
  })

  it('ranks name matches before path-only matches', async() => {
    vi.useFakeTimers()
    const NAME_MATCH = '/home/user/other/notes.md'
    recentDocuments = [
      { pathname: RECENT, isDirectory: false },
      { pathname: NAME_MATCH, isDirectory: false }
    ]
    const command = makeCommand()
    await command.run()

    const nameQuery = command.search('notes')
    expect(vi.getTimerCount()).toBe(0)
    expect((await nameQuery).map((item) => item.id)).toEqual([NAME_MATCH, RECENT])

    const pathQuery = command.search('notes/')
    expect((await pathQuery).map((item) => item.id)).toEqual([RECENT])
    expect(fileSearchMock).not.toHaveBeenCalled()
  })

  it('shows local matches immediately and starts only the last workspace query after 100 ms', async() => {
    vi.useFakeTimers()
    recentDocuments = [{ pathname: RECENT, isDirectory: false }]
    const command = makeCommand({ projectTree: { pathname: FOLDER }, tabs: [TAB] })
    await command.run()
    const pending = pendingSearch()
    fileSearchMock.mockReturnValue(Object.assign(pending.promise, { cancel: vi.fn() }))
    const first = expect(command.search('n')).rejects.toBeUndefined()
    await vi.advanceTimersByTimeAsync(80)
    const local = command.searchLocal('notes')
    expect(local.map(item => item.id)).toEqual([RECENT, TAB])
    const next = command.search('notes', local)
    await first
    await vi.advanceTimersByTimeAsync(99)
    expect(fileSearchMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(fileSearchMock).toHaveBeenCalledTimes(1)
    const [, , options] = fileSearchMock.mock.calls[0]
    expect(options.inclusions).toEqual(['*notes*.md'])
    const extra = FOLDER + '/notes-extra.md'
    options.didMatch(TAB)
    options.didMatch(extra)
    expect(local.map(item => item.id)).toEqual([RECENT, TAB])
    command.removeItem(RECENT)
    pending.resolve()
    expect((await next).map(item => item.id)).toEqual([TAB, extra])
  })

  it('cancels the debounce when the input is cleared or the palette closes', async() => {
    vi.useFakeTimers()
    const command = makeCommand({ projectTree: { pathname: FOLDER }, tabs: [TAB] })
    await command.run()
    const first = expect(command.search('note')).rejects.toBeUndefined()
    await vi.advanceTimersByTimeAsync(99)
    expect((await command.search('')).map(item => item.id)).toEqual([TAB])
    await first
    const next = expect(command.search('tab')).rejects.toBeUndefined()
    command.unload()
    await next
    await vi.advanceTimersByTimeAsync(100)
    expect(fileSearchMock).not.toHaveBeenCalled()
  })

  it('keeps the first 30 file matches and cancels only on the first extra path', async() => {
    vi.useFakeTimers()
    const cancel = vi.fn()
    const pending = pendingSearch()
    fileSearchMock.mockReturnValue(Object.assign(pending.promise, { cancel }))
    const command = makeCommand({ projectTree: { pathname: FOLDER } })
    const search = command.search('notes')
    await vi.advanceTimersByTimeAsync(99)
    expect(fileSearchMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    const [, , options] = fileSearchMock.mock.calls[0]
    const names = Array.from({ length: 30 }, (_, index) => FOLDER + '/notes-' + index + '.md')
    names.forEach((name, index) => {
      options.didSearchPaths(index + 1)
      options.didMatch(name)
    })
    expect(cancel).not.toHaveBeenCalled()
    options.didSearchPaths(31)
    options.didMatch(FOLDER + '/notes-extra.md')
    options.didSearchPaths(32)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(options.stopAfterPaths).toBe(31)
    pending.resolve()
    expect((await search).map(item => item.id)).toEqual(names)
  })

  it('cancels an in-flight folder search when the query is replaced or the palette closes', async() => {
    vi.useFakeTimers()
    const running = [vi.fn(), vi.fn()]
    running.forEach(cancel => {
      const pending = pendingSearch()
      cancel.mockImplementation(() => pending.resolve())
      fileSearchMock.mockReturnValueOnce(Object.assign(pending.promise, { cancel }))
    })
    const command = makeCommand({ projectTree: { pathname: FOLDER } })
    const first = expect(command.search('one')).rejects.toBeInstanceOf(Error)
    await vi.advanceTimersByTimeAsync(100)
    const next = expect(command.search('two')).rejects.toBeInstanceOf(Error)
    expect(running[0]).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(100)
    command.unload()
    expect(running[1]).toHaveBeenCalledTimes(1)
    await Promise.all([first, next])
  })

  it('puts recent matches before folder search results and removes duplicates', async() => {
    vi.useFakeTimers()
    recentDocuments = [{ pathname: RECENT, isDirectory: false }]
    const found = '/home/user/found-todo.md'
    fileSearchMock.mockImplementation(
      (_roots: unknown, _pattern: unknown, options: { didMatch: (result: string) => void }) => {
        options.didMatch(RECENT)
        options.didMatch(found)
        const promise = Promise.resolve() as Promise<void> & { cancel?: () => void }
        promise.cancel = vi.fn()
        return promise
      }
    )
    const command = makeCommand({ projectTree: { pathname: '/home/user' } })
    await command.run()

    const search = command.search('todo')
    await vi.advanceTimersByTimeAsync(100)
    const results = await search

    expect(results.map((item) => ({ id: item.id, group: item.group }))).toEqual([
      { id: RECENT, group: 'recently opened' },
      { id: found, group: 'file results' }
    ])
  })
})
