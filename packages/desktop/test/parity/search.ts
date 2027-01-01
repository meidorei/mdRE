// Compare the *visible* search results, including each build's debounce
// in Quick Open. Run from packages/desktop against two portable builds.
// tsx test/parity/search.ts <external dir> <baseline.exe> <mdre.exe> [rounds] [files] [--tauri-baseline] [--quick-waits=300,100]
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'
import { benchmarkDirectory } from './benchPaths'
import { sha256 } from './myreComparison'
import { markWindowsProfile, startPortable } from './webview'

type Mode = 'quick' | 'sidebar'
type Query = 'limited' | 'none' | 'some' | 'replaced'
export interface Row {
  round: number
  edition: 'tauri' | 'electron' | 'baseline'
  mode: Mode
  query: Query
  elapsed: number
  count: number
  // Historical runs predate local matches and used 300 ms in both builds.
  quickWaitMs?: number
}

export function fixture(path: string, count: number): string[] {
  const names: string[] = []
  for (let i = 0; i < count; ++i) {
    const folder = join(path, '目录-' + Math.floor(i / 50))
    mkdirSync(folder, { recursive: true })
    const name = '笔记-' + i + (i % 10 === 0 && i < 80 ? '-rarez' : '') + '-commonz.md'
    writeFileSync(join(folder, name), '# ' + name + '\n\n正文 📝\n')
    if (name.includes('rarez')) names.push(name)
  }
  return names.sort()
}

export async function run(
  page: Page, mode: Mode, query: Query, some: string[], quickWaitMs: number,
  record?: (markers: { start: number; detected: number; frame: number; visible: number }) => void
) {
  const quick = mode === 'quick'
  const field = page.locator(quick ? '.command-palette input.search:visible' : '.side-bar .search-input').first()
  const prefix = { limited: 'common', some: 'rare', none: 'unmatched', replaced: 'rare' }[query]
  const count = query === 'limited' ? (quick ? 30 : 100) : query === 'none' ? 0 : some.length
  if (query === 'replaced') {
    await field.fill('common')
    await field.press('z')
  }
  await field.fill(prefix)
  // The two versions may search on input or keyup. Start at the keydown
  // of the last character to exclude the test's IPC calls in either case.
  await field.evaluate(input => {
    input.addEventListener('keydown', () => performance.mark('mdre-search-start'), { capture: true, once: true })
  })
  await field.press('z')
  const result = await page.evaluate(async({ quick, count }) => {
    const start = performance.getEntriesByName('mdre-search-start').at(-1)?.startTime
    if (start === undefined) throw new Error('Missing keydown')
    const selector = quick ? '.commands .command-item .title' : '.side-bar-search .search-result-item .filename'
    // Tuple members keep tsx's Node-only function-name helper out of the page.
    const [frame, names, ready] = [
      () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())),
      () => Array.from(document.querySelectorAll<HTMLElement>(selector))
        .filter(node => node.offsetWidth && node.offsetHeight)
        .map(node => node.textContent?.trim().split(/[\\/]/).at(-1) ?? ''),
      (items: string[]) => items.length === count && (count > 0 || (quick
        ? !!document.querySelector<HTMLElement>('.command-palette .no-results')?.offsetHeight
        : document.querySelector('.side-bar-search .search-message-section')?.textContent?.trim() === 'No results found.'))
    ] as const
    for (;;) {
      const items = names()
      if (ready(items)) {
        const detected = performance.now()
        await frame()
        const first = performance.now()
        await frame()
        const current = names()
        if (ready(current)) {
          const visible = performance.now()
          return { elapsed: visible - start, names: current, markers: { start, detected, frame: first, visible } }
        }
      }
      if (performance.now() > start + 12000) {
        throw new Error('Search expected ' + count + ' results, got ' + items.length + ' (' + items.slice(0, 2) + ')')
      }
      await frame()
    }
  }, { quick, count })
  record?.(result.markers)
  if (quick) assert(result.elapsed >= quickWaitMs - 5, 'Missing quick search wait or stale results')
  assert.equal(new Set(result.names).size, count)
  if (query === 'some' || query === 'replaced') assert.deepEqual(result.names.sort(), some)
  if (query === 'limited') assert(result.names.every(n => n.endsWith('-commonz.md')))
  if (query === 'replaced') {
    await delay(400)
    const selector = quick ? '.commands .command-item .title' : '.side-bar-search .search-result-item .filename'
    const names = await page.locator(selector).allTextContents()
    assert.deepEqual(names.map(n => n.trim().split(/[\\/]/).at(-1)).sort(), some)
  }
  return { elapsed: result.elapsed, count, ...(quick ? { quickWaitMs } : {}) }
}

export async function openSearch(page: Page) {
  await page.waitForFunction(() => {
    type Store = { availableRoots?: unknown[]; rootCommand?: { subcommands: { id: string; execute?(): void }[] } }
    const pinia = (document.getElementById('app') as unknown as {
      __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, Store> } } } }
    }).__vue_app__.config.globalProperties.$pinia
    return pinia._s.get('project')?.availableRoots?.length === 1 &&
      pinia._s.get('commandCenter')?.rootCommand?.subcommands.some(c => c.id === 'file.quick-open' && c.execute)
  })
  await page.evaluate(() => {
    type Store = { showSideBar: boolean; rootCommand: { subcommands: { id: string; execute(): void }[] } }
    const pinia = (document.getElementById('app') as unknown as {
      __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, Store> } } } }
    }).__vue_app__.config.globalProperties.$pinia
    const layout = pinia._s.get('layout')
    const command = pinia._s.get('commandCenter')?.rootCommand.subcommands.find(c => c.id === 'file.quick-open')
    if (!layout || !command) throw new Error('Missing project commands')
    layout.showSideBar = true
    command.execute()
  })
}

async function main() {
  const args = process.argv.slice(2)
  const waits = args.at(-1)?.startsWith('--quick-waits=') ? args.pop() : '--quick-waits=300,100'
  assert(waits)
  assert.match(waits, /^--quick-waits=(100|300),(100|300)$/)
  const [beforeWait, afterWait] = waits.slice('--quick-waits='.length).split(',').map(Number)
  const baseline = args.at(-1) === '--tauri-baseline' ? 'baseline' : 'electron'
  if (baseline === 'baseline') args.pop()
  if (baseline === 'electron') assert.equal(beforeWait, 300, 'The original Electron uses a 300 ms debounce')
  assert(args.length >= 3 && args.length <= 5)
  const [root, before, tauri, repeats = '10', size = '1000'] = args
  const outside = relative(resolve('../..'), root)
  assert(isAbsolute(root) && (outside.startsWith('..' + sep) || isAbsolute(outside)))
  assert(isAbsolute(before) && isAbsolute(tauri))
  assert(Number.isInteger(+repeats) && +repeats > 0 && Number.isInteger(+size) && +size >= 120)
  mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(join(root, 'ui-search-'))
  const programs = { [baseline]: sha256(before), tauri: sha256(tauri) }
  writeFileSync(join(directory, 'programs.json'), JSON.stringify(programs, null, 2))
  const project = join(directory, '笔记')
  const some = fixture(project, +size)
  console.log(directory)
  const rows: Row[] = []
  for (let round = 0; round < +repeats; ++round) {
    const editions: Row['edition'][] = round % 2 ? ['tauri', baseline] : [baseline, 'tauri']
    for (const edition of editions) {
      const profile = benchmarkDirectory(directory, edition === 'tauri', round, +repeats)
      mkdirSync(profile)
      writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
        language: 'en', autoSave: false, openFolderInNewWindow: false, openFilesInNewWindow: false
      }))
      const runtime = edition === 'electron' ? 'electron' : 'tauri'
      if (runtime === 'tauri') markWindowsProfile(profile)
      const host = await startPortable(edition === 'tauri' ? tauri : before, runtime, profile, [project])
      const { page } = host
      const errors: string[] = []
      page.on('pageerror', e => errors.push(e.message))
      try {
        await openSearch(page)
        for (const mode of ['quick', 'sidebar'] as const) {
          if (mode === 'sidebar') {
            await page.locator('.command-palette input.search:visible').first().press('Escape')
            await page.locator('.side-bar .search-button').click()
          }
          for (const query of ['some', 'none', 'limited', 'replaced'] as const) {
            const wait = edition === 'tauri' ? afterWait : beforeWait
            const row = { round, edition, mode, query, ...await run(page, mode, query, some, wait) }
            rows.push(row)
            console.log(JSON.stringify(row))
            writeFileSync(join(directory, 'measurements.json'), JSON.stringify(rows, null, 2))
          }
        }
        assert.deepEqual(errors, [])
      } finally {
        await host.close()
      }
    }
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
