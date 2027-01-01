// Compare the frozen portable builds. Run serially on an idle desktop.
// tsx test/parity/bench.ts <external dir> <baseline.exe> <mdre.exe> [rounds] [refresh Hz] [--tauri-baseline] [--startup-only]
import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, isAbsolute, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { Page } from 'playwright'
import { benchmarkDirectory } from './benchPaths'
import { openBenchmarkFile, settle, showBenchmarkTabs, tableDocument } from './editor'
import { sha256 } from './myreComparison'
import { startPortable, markWindowsProfile } from './webview'

type Edition = 'electron' | 'baseline' | 'tauri'
export interface Measurement {
  round: number
  edition: Edition
  launch: 'fresh' | 'repeat'
  values: Record<string, number>
  events: Record<string, number[]>
}
type Sample = Measurement['values']

// Read navigation entries only after the regular editable-area timer stops.
// Each page timestamp has to fall between its request and reply in Node.
const startupPhases = async(page: Page, ready: number): Promise<Sample> => {
  let low = -Infinity
  let high = Infinity
  for (let i = 0; i < 16; i++) {
    const start = performance.now()
    const now = await page.evaluate(() => performance.now())
    high = Math.min(high, performance.now() - now)
    low = Math.max(low, start - now)
  }
  assert(low <= high, 'Inconsistent clock samples')
  const navigation = await page.evaluate(() => {
    const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
    const resources = performance.getEntriesByType('resource')
    const boot = resources.find(item => item.name.endsWith('/desktop_boot'))
    return {
      responseStart: nav.responseStart,
      responseEnd: nav.responseEnd,
      domReady: nav.domContentLoadedEventEnd,
      bootStart: boot?.startTime ?? 0,
      bootEnd: boot ? boot.startTime + boot.duration : 0,
      visible: Number(document.visibilityState === 'visible'),
      focused: Number(document.hasFocus())
    }
  })
  return { ...navigation, navigationToEditable: ready - (low + high) / 2, clockInterval: high - low }
}

const memory = async(pid: number): Promise<Sample> => {
  const { stdout } = await promisify(execFile)('pwsh.exe', [
    '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/memory.ps1'), String(pid)
  ], { windowsHide: true, timeout: 18000 })
  return JSON.parse(stdout)
}

const query = async(page: Page, folder: string, mode: 'files' | 'text', i: number) => page.evaluate(
  ({ folder, mode, i }) => new Promise<number[]>((resolve, reject) => {
    const id = mode + '-' + i
    const start = performance.now()
    let elapsed = -1
    let count = 0
    const timer = setTimeout(() => reject(new Error('Search timed out')), 20000)
    const unlisten = [
      window.ripgrep.onMatch(event => {
        const e = event as { searchId: string; payload: { matches: unknown[] } }
        if (e.searchId !== id) return
        if (elapsed < 0) elapsed = performance.now() - start
        count += mode === 'files' ? 1 : e.payload.matches.length
      }),
      window.ripgrep.onDone(event => {
        if ((event as { searchId: string }).searchId !== id) return
        clearTimeout(timer)
        unlisten.forEach(fn => fn())
        resolve([elapsed, performance.now() - start, count])
      }),
      window.ripgrep.onError(event => reject(new Error(JSON.stringify(event))))
    ]
    void window.ripgrep.start({
      searchId: id, directories: [folder], mode, pattern: mode === 'files' ? '' : 'needle',
      options: { inclusions: ['*.md'] }
    }).catch(reject)
  }), { folder, mode, i }
)

const quantile = (data: number[], fraction = 0.5): number => {
  const sorted = [...data].sort((a, b) => a - b)
  return sorted[Math.ceil(fraction * sorted.length) - 1]
}

const fixture = (root: string) => {
  const project = join(root, '笔记')
  mkdirSync(project)
  for (let i = 0; i < 500; i++) {
    writeFileSync(join(project, '笔记-' + i + '.md'), '# Text\n\n' + ('Note ' + i + ' 中文📝needle\n').repeat(8))
  }
  const small = join(root, 'small.md')
  const large = join(root, 'large.md')
  writeFileSync(large, tableDocument())
  writeFileSync(small, 'Small document\n\n'.repeat(1000))
  // Same distinct paragraphs as MyRE's e2e/tests/stability/perf.spec.ts.
  const long = join(root, 'long.md')
  const paragraphs = Array.from({ length: 10000 }, (_, i) => 'paragraph ' + i).join('\n\n')
  writeFileSync(long, paragraphs)
  return { project, small, large, long, paragraphs }
}

const runWorkload = async(
  page: Page, pid: number, sample: ReturnType<typeof fixture>, result: Sample, events: Measurement['events']
) => {
  const { project, small, large, long, paragraphs } = sample
  await showBenchmarkTabs(page)
  const open = async(pathname: string) => openBenchmarkFile(page, pathname)
  const tab = async(name: string) => page.evaluate(label => {
    const entry = Array.from(document.querySelectorAll<HTMLLIElement>('.tabs-container > li'))
      .find(tab => tab.getAttribute('aria-label') === label)
    if (!entry) throw new Error('Missing tab ' + label)
    entry.click()
  }, name)
  const tables = async() => page.waitForFunction(() => document.querySelectorAll('.editor-component table').length === 55)
  const plain = async() => page.waitForFunction(() =>
    document.querySelector('.editor-component .mu-paragraph-content')?.textContent?.includes('Small document'))
  const timed = async(task: () => Promise<unknown>, ready: () => Promise<unknown>) => {
    const before = performance.now()
    await task()
    await ready()
    await settle(page)
    return performance.now() - before
  }
  result.openPlainMs = await timed(() => open(small), plain)
  result.openTablesMs = await timed(() => open(large), tables)
  const scroll = await page.locator('.editor-component.mu-editor').evaluate(async node => {
    const times: number[] = []
    const max = node.scrollHeight - node.clientHeight
    if (max < 5000) throw new Error('Table document missing')
    let last = await new Promise<number>(resolve => requestAnimationFrame(resolve))
    for (let i = 1; i <= 120; i++) {
      node.scrollTop = Math.min(max, i * 100)
      const next = await new Promise<number>(resolve => requestAnimationFrame(resolve))
      times.push(next - last)
      last = next
    }
    node.scrollTop = 3000
    return times
  })
  events.frames = scroll
  result.frameP95Ms = quantile(scroll, 0.95)
  const doubleFrame = 2000 / result.refreshHz
  result.longFramesPercent = scroll.filter(ms => ms > doubleFrame).length * 100 / scroll.length
  // DOMHighResTimeStamp rounds to 0.1 ms, so e.g. 12.2 ms can still be
  // exactly two refresh cycles on a 165 Hz display. Report both cutoffs.
  result.overTwoRoundedFramesPercent = scroll.filter(ms => ms > Math.ceil(doubleFrame * 10) / 10 + 1e-6).length * 100 / scroll.length
  result.over33msPercent = scroll.filter(ms => ms > 33.34).length * 100 / scroll.length
  await delay(450)
  const multi = await memory(pid)
  result.multiWorkingSet = multi.workingSet
  result.multiPrivateWorkingSet = multi.privateWorkingSet
  const switches: number[] = []
  const returns: number[] = []
  for (let i = 0; i < 10; i++) {
    switches.push(await timed(() => tab('small.md'), plain))
    returns.push(await timed(() => tab('large.md'), async() => {
      await tables()
      await page.waitForFunction(() => document.querySelector('.editor-component.mu-editor')?.scrollTop === 3000)
    }))
  }
  events.switchPlain = switches
  events.switchTables = returns
  result.switchPlainMs = quantile(switches)
  result.switchTablesMs = quantile(returns)
  for (const mode of ['files', 'text'] as const) {
    const first: number[] = []
    const times: number[] = []
    for (let i = 0; i < 6; i++) {
      const [start, all, count] = await query(page, project, mode, i)
      assert.equal(count, mode === 'files' ? 500 : 4000)
      if (i) {
        first.push(start)
        times.push(all)
      }
    }
    events[mode + 'First'] = first
    events[mode + 'All'] = times
    result[mode + 'FirstMs'] = quantile(first)
    result[mode + 'AllMs'] = quantile(times)
  }
  await tab('small.md')
  await plain()
  await settle(page)
  const first = page.locator('.mu-paragraph-content').first()
  await first.click()
  await page.keyboard.press('End')
  const type = async(key: string, text: string) => {
    const insert: number[] = []
    const input: number[] = []
    for (const char of text) {
      const before = performance.now()
      await page.keyboard.insertText(char)
      insert.push(performance.now() - before)
      await settle(page)
      input.push(performance.now() - before)
    }
    assert((await first.innerText()).includes(text))
    events[key] = input
    events[key + 'Dispatch'] = insert
    result[key + 'P95Ms'] = quantile(input, 0.95)
    result[key + 'MedianMs'] = quantile(input)
    result[key + 'DispatchP95Ms'] = quantile(insert, 0.95)
  }
  // Save only this round's disposable document. No global clipboard or input.
  const save = async() => page.evaluate(async() => {
    const app = document.getElementById('app') as unknown as {
      __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, { FILE_SAVE: (o: { waitForResult: boolean }) => Promise<{ status: string }> }> } } } }
    }
    const saved = await app.__vue_app__.config.globalProperties.$pinia._s.get('editor')?.FILE_SAVE({ waitForResult: true })
    if (saved?.status !== 'saved') throw new Error('Could not save sample ' + saved?.status)
  })
  const clean = async() => page.waitForFunction(() => !document.querySelector('.tabs-container li.active.unsaved'))
  const readBack = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trimEnd()
  const text = '测试输入中文内容以及表情📝共三十次连续输入操作用于计时'
  await type('input', text)
  result.saveMs = await timed(save, clean)
  assert.equal(readBack(small), ('Small document' + text + '\n\n' + 'Small document\n\n'.repeat(999)).trimEnd())
  const tenThousand = async() => page.waitForFunction(() => {
    const blocks = document.querySelectorAll('.editor-component .mu-paragraph-content')
    return blocks.length === 10000 && blocks[9999].textContent === 'paragraph 9999'
  })
  result.open10kMs = await timed(() => open(long), tenThousand)
  await first.click()
  await page.keyboard.press('End')
  await settle(page)
  const phrase = '中文测试文档内容与输入📝'
  await type('input10k', phrase)
  result.save10kMs = await timed(save, clean)
  assert.equal(readBack(long), paragraphs.replace('paragraph 0', 'paragraph 0' + phrase))
  result.longPrivateWorkingSet = (await memory(pid)).privateWorkingSet
}

const main = async() => {
  const args = process.argv.slice(2)
  const startupOnly = args.at(-1) === '--startup-only'
  if (startupOnly) args.pop()
  const baseline = args.at(-1) === '--tauri-baseline' ? 'baseline' : 'electron'
  if (baseline === 'baseline') args.pop()
  assert(args.length >= 3 && args.length <= 5)
  const [dir, before, tauri, runs, rate] = args
  const refreshHz = Number(rate || 60)
  assert(Number.isFinite(refreshHz) && refreshHz > 0)
  const local = relative(resolve('../..'), dir)
  assert(isAbsolute(dir) && (isAbsolute(local) || local.startsWith('..')))
  const count = Number(runs || 5)
  assert(Number.isInteger(count) && count > 0)
  mkdirSync(dir, { recursive: true })
  const root = mkdtempSync(join(dir, 'bench-'))
  const samples: Measurement[] = []
  console.log(root)
  if (baseline === 'baseline' || startupOnly || (before !== '-' && tauri !== '-')) {
    assert(isAbsolute(before) && isAbsolute(tauri))
    const programs = { [baseline]: sha256(before), tauri: sha256(tauri) }
    writeFileSync(join(root, 'programs.json'), JSON.stringify(programs, null, 2))
  }
  for (let round = 0; round < count; round++) {
    const editions: Edition[] = round % 2 ? ['tauri', baseline] : [baseline, 'tauri']
    for (const edition of editions) {
      const exe = edition === 'tauri' ? tauri : before
      if (exe === '-') continue
      assert(isAbsolute(exe))
      const folder = benchmarkDirectory(root, edition === 'tauri', round, count)
      const profile = join(folder, 'profile')
      mkdirSync(profile, { recursive: true })
      writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
        language: 'zh-CN', openFilesInNewWindow: false, autoSave: false, startUpAction: 'restoreAll'
      }))
      const runtime = edition === 'electron' ? 'electron' : 'tauri'
      if (runtime === 'tauri') markWindowsProfile(profile)
      const data = fixture(folder)
      for (const launch of ['fresh', 'repeat'] as const) {
        const host = await startPortable(exe, runtime, profile)
        const ready = performance.now()
        const values: Sample = { startupMs: host.startup, refreshHz, fixtureDirectoryUnits: folder.length }
        const events: Measurement['events'] = {}
        console.log(edition, round, launch, 'ready', host.startup)
        try {
          await delay(1400)
          assert(host.child.pid)
          if (startupOnly) {
            Object.assign(values, await startupPhases(host.page, ready))
          } else {
            Object.assign(values, await memory(host.child.pid))
            if (launch === 'repeat') await runWorkload(host.page, host.child.pid, data, values, events)
          }
          samples.push({ edition, round, launch, values, events })
          writeFileSync(join(root, startupOnly ? 'startup.json' : 'measurements.json'), JSON.stringify(samples, null, 2))
          console.log(JSON.stringify({ edition, round, launch, values }))
        } finally {
          await host.close()
        }
      }
    }
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
