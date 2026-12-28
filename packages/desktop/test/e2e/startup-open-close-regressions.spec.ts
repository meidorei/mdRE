import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import type { ApplicationState } from '../../src/shared/types/applicationState'
import { forwardArguments, launchElectron, sendIpcToRenderer } from './helpers'
import { holdFinalCheckpoint, requestQuit, sessionDialogs } from '../parity/sessionDialogs'

let directory: string
let profile: string
const running = new Set<ElectronApplication>()
test.beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'mt-startup-open-close-'))
  profile = join(directory, 'profile')
})
test.afterEach(async() => {
  for (const app of running) await app.close()
  running.clear()
  rmSync(directory, { recursive: true, force: true })
})
const statePath = () => join(profile, 'state', 'application-state.json')
const state = (): ApplicationState => JSON.parse(readFileSync(statePath(), 'utf8'))
const launch = async(args: string[], preferences: Record<string, unknown> = {}) => {
  const launched = await launchElectron(args, {
    userDataDir: profile,
    preferences: { language: 'en', autoSave: false, openFilesInNewWindow: false, ...preferences },
    suppressErrorDialog: true
  })
  running.add(launched.app)
  // A cold window can be ready before the first session checkpoint reaches disk.
  await expect.poll(() => existsSync(statePath())).toBe(true)
  return launched
}

test('Save As writes the exact extensionless dialog path without overwriting its md sibling', async() => {
  const original = join(directory, 'original.md')
  const destination = join(profile, 'notes')
  mkdirSync(profile)
  const sibling = `${destination}.md`
  writeFileSync(original, 'Original editor text')
  writeFileSync(sibling, 'Unrelated file must survive')
  const { app, page } = await launch([original])
  await sessionDialogs(app, { saves: [destination] })
  await sendIpcToRenderer(app, 'mt::editor-ask-file-save-as')
  await expect.poll(() => state().session.windows[0].documents[0].title).not.toBe('original.md')
  expect(readFileSync(sibling, 'utf8')).toBe('Unrelated file must survive')
  expect(existsSync(destination)).toBe(true)
  expect(readFileSync(destination, 'utf8').trim()).toBe('Original editor text')
  await page
    .getByRole('textbox', { name: 'Document', exact: true })
    .fill('Saved again without extension')
  await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
  await expect
    .poll(() => readFileSync(destination, 'utf8').trim())
    .toBe('Saved again without extension')
  expect(readFileSync(sibling, 'utf8')).toBe('Unrelated file must survive')
  await app.close()
  running.delete(app)
  const restored = await launch([])
  await expect(restored.page.getByRole('textbox', { name: 'Document', exact: true })).toContainText(
    'Saved again without extension'
  )
})

for (const newWindows of [false, true]) {
  test(`explicit read-only overrides workspace restoration (new windows=${newWindows})`, async() => {
    const folder = join(directory, 'workspace')
    mkdirSync(folder)
    const pathname = join(folder, 'note.md')
    writeFileSync(pathname, 'Workspace file')
    const first = await launch([folder, pathname])
    await expect.poll(() => state().recentWorkspaces[0]?.files.length).toBe(1)
    await first.app.close()
    running.delete(first.app)
    const restored = await launch(['--read-only', folder, pathname], {
      openFilesInNewWindow: newWindows
    })
    await expect(restored.page.locator('.mu-read-only')).toBeVisible()
    await expect
      .poll(() =>
        state()
          .session.windows.flatMap((window) => window.documents)
          .map((document) => document.readOnly)
      )
      .toEqual(newWindows ? [true, true] : [true])
    expect(readFileSync(pathname, 'utf8')).toBe('Workspace file')
  })
}

for (const newWindows of [true, false]) {
  test(`cold CLI startup honors openFilesInNewWindow=${newWindows}`, async() => {
    const first = join(directory, 'one.md')
    const second = join(directory, 'two.md')
    writeFileSync(first, 'First CLI file')
    writeFileSync(second, 'Second CLI file')
    const { app } = await launch([first, second], { openFilesInNewWindow: newWindows })
    await expect.poll(() => state().session.windows.length).toBe(newWindows ? 2 : 1)
    const windows = state().session.windows
    expect(windows.map((window) => window.documents.length)).toEqual(newWindows ? [1, 1] : [2])
    expect(
      windows.flatMap((window) => window.documents.map((document) => document.title)).sort()
    ).toEqual(['one.md', 'two.md'])
    await expect.poll(() => app.windows().length).toBe(newWindows ? 2 : 1)
  })
}

test('cold explicit new-window keeps multiple files grouped despite the preference', async() => {
  const first = join(directory, 'one.md')
  const second = join(directory, 'two.md')
  writeFileSync(first, 'First CLI file')
  writeFileSync(second, 'Second CLI file')
  await launch(['--new-window', first, second], { openFilesInNewWindow: true })
  await expect
    .poll(() => state().session.windows.map((window) => window.documents.length))
    .toEqual([2])
})

for (const initialDirty of [false, true]) {
  test(`persisted edits after a final checkpoint cancel quit (discard=${initialDirty})`, async() => {
    const firstPath = join(directory, 'one.md')
    const secondPath = join(directory, 'two.md')
    writeFileSync(firstPath, 'First clean file')
    writeFileSync(secondPath, 'Second clean file')
    const { app, page } = await launch([firstPath], { startUpAction: 'blank' })
    const opened = app.waitForEvent('window')
    await forwardArguments(app, '--new-window', secondPath)
    const second = await opened
    await expect(second.getByRole('textbox', { name: 'Document', exact: true })).toContainText(
      'Second clean file'
    )
    await expect.poll(() => state().session.windows.length).toBe(2)
    if (initialDirty) {
      await page
        .getByRole('textbox', { name: 'Document', exact: true })
        .fill('Earlier consented draft')
      await expect.poll(() => state().session.windows[0].documents[0].content.kind).toBe('recovery')
    }
    const dialogs = await sessionDialogs(app, { choices: initialDirty ? [1, 2] : [2] })
    const last = await holdFinalCheckpoint(app, second)
    await requestQuit(app)
    await expect.poll(last.held).toBe(true)
    const before = state().session.windows[0]
    const firstWindowId = before.id
    const content = before.documents[0].content
    const previousRevision = content.kind === 'recovery' ? content.contentRevision : 0
    await page
      .getByRole('textbox', { name: 'Document', exact: true })
      .fill('New edit after final checkpoint')
    await expect
      .poll(() => {
        const latest = state().session.windows.find((window) => window.id === firstWindowId)
          ?.documents[0].content
        return latest?.kind === 'recovery' && latest.contentRevision > previousRevision
      })
      .toBe(true)
    await last.release()
    const expected = initialDirty ? 2 : 1
    await expect.poll(async() => {
      const count = await dialogs.count()
      if (count < expected) await requestQuit(app)
      return count
    }).toBe(expected)
    expect(app.windows()).toHaveLength(2)
    expect(state().session.lifecycle).toBe('running')
    expect(
      state().session.windows.find((window) => window.id === firstWindowId)?.documents[0].content
        .kind
    ).toBe('recovery')
    expect(readFileSync(firstPath, 'utf8')).toBe('First clean file')
    await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toContainText(
      'New edit after final checkpoint'
    )
  })
}
