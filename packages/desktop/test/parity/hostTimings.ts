// tsx test/parity/hostTimings.ts <external directory> <parity-tests.exe> search|open [windows]
// Diagnostic only. These measurements never feed into the migration score.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'
import { settle, showBenchmarkTabs, state } from './editor'
import { examples, fixture as documentFixture, observeOpening } from './muyaBench'
import { sha256 } from './muyaComparison'
import { fixture as searchFixture, openSearch, run as search } from './search'
import { markWindowsProfile, startPortable } from './webview'

type Host = Awaited<ReturnType<typeof startPortable>>
type Marks = Record<string, number>
const ordered = (marks: Marks, order: string[]) => {
  for (const [i, key] of order.entries()) {
    assert(Number.isFinite(marks[key]), 'Missing timestamp ' + key)
    if (i) assert(marks[key] >= marks[order[i - 1]], 'Unexpected order at ' + key)
  }
}

// Rust Instant and performance.now() have different origins. Each sync
// marker lies between the page request and its resolution. Keep the full
// uncertainty interval, including one tick of the WebView timer.
const connect = async({ page, child }: Host) => {
  const records: { id: string; stage: string; ms: number }[] = []
  const pipe = createInterface({ input: child.stderr })
  pipe.on('line', line => {
    const match = /^mdre-timing (\S+) (\w+) (\d+)$/.exec(line)
    if (match) records.push({ id: match[1], stage: match[2], ms: Number(match[3]) / 1000 })
  })
  const take = async(id: string, count: number) => {
    const deadline = Date.now() + 3000
    for (;;) {
      const rows = records.filter(r => r.id === id)
      if (rows.length >= count) {
        assert.equal(rows.length, count, 'Extra timing markers for ' + id)
        return rows
      }
      assert(Date.now() < deadline, 'Missing ' + id + ' markers. Check the parity-tests build and MDRE_TEST_TIMINGS.')
      await delay(10)
    }
  }
  const bounds = await page.evaluate(async() => {
    const stamps = []
    for (let i = 0; i < 16; i++) {
      const start = performance.now()
      await window.electron.ipcRenderer.invoke('mt::boot-info-async')
      stamps.push([start, performance.now()])
    }
    return stamps
  })
  const anchors = await take('clock', bounds.length)
  const low = Math.max(...anchors.map(({ ms }, i) => bounds[i][0] - ms)) - 0.1
  const high = Math.min(...anchors.map(({ ms }, i) => bounds[i][1] - ms)) + 0.1
  assert(low <= high, 'Clock intervals do not intersect')
  const read = async(id: string, order: string[], extra: string[] = []) => {
    const rows = await take(id, order.length + extra.length)
    const result: Marks = Object.fromEntries(rows.map(({ stage, ms }) => [stage, ms + (low + high) / 2]))
    assert.deepEqual(Object.keys(result).sort(), [...order, ...extra].sort())
    ordered(result, order)
    records.splice(0, records.length)
    return result
  }
  return { read, uncertaintyMs: (high - low) / 2 }
}
type Clock = Awaited<ReturnType<typeof connect>>

const observeSearch = async(page: Page) => page.evaluateHandle(() => {
  const field = document.querySelector<HTMLInputElement>('.command-palette input.search')
  const panel = document.querySelector('.command-palette')
  if (!field || !panel) throw new Error('Missing quick open')
  const api = window.ripgrep
  const start = api.start
  const stamps: Marks = {}
  const data = { id: '', count: 0, cancelled: false, stamps }
  const controller = new AbortController()
  const { signal } = controller
  field.addEventListener('keydown', event => {
    if (event.key === 'z') stamps.down = performance.now()
  }, { capture: true, signal })
  field.addEventListener('keyup', event => {
    if (event.key === 'z') stamps.up = performance.now()
  }, { capture: true, signal })
  // A replacement query may also start a scan for the previous text.
  // Match the final keydown, searchId and the UI's final request.
  api.start = request => {
    const { searchId } = request as { searchId: string }
    stamps.request = performance.now()
    data.id = searchId
    data.count = 0
    data.cancelled = false
    for (const key of ['ack', 'first', 'terminal', 'dom']) delete stamps[key]
    const pending = start(request)
    void pending.then(reply => {
      if (data.id === searchId && reply.searchId === searchId) stamps.ack = performance.now()
    })
    return pending
  }
  const [current] = [(message: unknown) => data.id && (message as { searchId: string }).searchId === data.id]
  const stop = [
    api.onMatch(message => {
      if (!current(message)) return
      stamps.first ??= performance.now()
      data.count++
    }),
    api.onDone(message => { if (current(message)) stamps.terminal = performance.now() }),
    api.onCancelled(message => {
      if (!current(message)) return
      data.cancelled = true
      stamps.terminal = performance.now()
    })
  ]
  const dom = new MutationObserver(() => {
    if (!stamps.terminal || stamps.dom) return
    if (!panel.querySelector('.command-item, .no-results')) return
    stamps.dom = performance.now()
  })
  dom.observe(panel, { childList: true, subtree: true })
  return {
    data,
    finish() {
      api.start = start
      controller.abort()
      stop.forEach(off => off())
      dom.disconnect()
    }
  }
})

const searchRows = async(page: Page, clock: Clock, names: string[]) => {
  await openSearch(page)
  await page.locator('.command-palette input.search').waitFor()
  const rows = []
  for (let cycle = 0; cycle < 3; cycle++) {
    for (const query of ['some', 'none', 'limited', 'replaced'] as const) {
      const probe = await observeSearch(page)
      const visibility: Marks = {}
      const result = await search(page, 'quick', query, names, 100, markers => { Object.assign(visibility, markers) })
      await probe.evaluate(async({ data }) => {
        const deadline = performance.now() + 3000
        while (!data.stamps.ack && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
      })
      const { id, count, cancelled, stamps: p } = await probe.evaluate(({ data, finish }) => {
        finish()
        return data
      })
      await probe.dispose()
      assert.match(id, /^rg-\d{13}-\d+$/)
      assert.equal(count, query === 'limited' ? 31 : result.count)
      assert.equal(cancelled, query === 'limited')
      Object.assign(p, visibility)
      ordered(p, ['down', 'up', 'request', ...(count ? ['first'] : []), 'terminal', 'dom', 'detected', 'frame', 'visible'])
      ordered(p, ['request', 'ack'])
      assert(p.request - p.up >= 95, 'Missing debounce')
      const h = await clock.read(id, ['entry', 'authorize', 'authorized', 'spawn', 'worker', 'scan',
        ...(count ? ['first'] : []), 'terminal'], ['reply'])
      ordered(h, ['spawn', 'reply'])
      // Neither first match nor completion is required to wait for the start reply.
      assert(h.entry >= p.request - clock.uncertaintyMs && h.reply <= p.ack + clock.uncertaintyMs)
      if (count) assert(h.first <= p.first + clock.uncertaintyMs)
      assert(h.terminal <= p.terminal + clock.uncertaintyMs)
      rows.push({
        cycle, query, id, count, host: h, page: p,
        durations: {
          waitMs: p.request - p.up, ingressMs: h.entry - p.request, dispatchMs: h.authorize - h.entry,
          authorizeMs: h.authorized - h.authorize, registerMs: h.spawn - h.authorized,
          workerMs: h.worker - h.spawn, scannerMs: h.scan - h.worker, scanToEndMs: h.terminal - h.scan,
          ...(count ? { scanToFirstMs: h.first - h.scan, firstDeliveryMs: p.first - h.first } : {}),
          hostReplyMs: h.reply - h.entry, returnMs: p.ack - h.reply, ackMs: p.ack - p.request,
          terminalMs: p.terminal - p.request, deliveryMs: p.terminal - h.terminal,
          domMs: p.dom - p.terminal, detectionMs: p.detected - p.dom,
          firstFrameMs: p.frame - p.detected, nextFrameMs: p.visible - p.frame,
          frameWaitMs: p.visible - p.dom, totalMs: result.elapsed
        }
      })
    }
  }
  return rows
}

const openRows = async(page: Page, clock: Clock, directory: string, round: number) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const metrics = async(): Promise<Marks> => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return Object.fromEntries(metrics.map(m => [m.name, m.value]))
  }
  await showBenchmarkTabs(page)
  const rows = []
  for (const sample of examples('indent', round)) {
    const file = join(directory, sample.label + '.md')
    const { content } = documentFixture(sample)
    writeFileSync(file, content, { flag: 'wx' })
    const collect = await observeOpening(page)
    const before = await metrics()
    const probe = await page.evaluateHandle(path => {
      const marks: Marks = {}
      const ipc = window.electron.ipcRenderer
      // The editor subscribed before this probe. It can parse and mount
      // synchronously before our document-opened listener is called.
      type Store = { $onAction(handler: (action: { name: string }) => void): () => void }
      const app = document.getElementById('app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, Store> } } } }
      }
      const editor = app.__vue_app__.config.globalProperties.$pinia._s.get('editor')
      if (!editor) throw new Error('Missing editor store')
      const off = editor.$onAction(({ name }) => {
        if (name !== 'UPDATE_CURRENT_FILE') return
        marks.update = performance.now()
        off()
      })
      ipc.once('mt::state::document-opened', () => { marks.opened = performance.now() })
      const container = document.querySelector('.editor-component')
      if (!container) throw new Error('Missing editor')
      const observer = new MutationObserver(() => {
        if (!marks.opened || !container.querySelector('li')) return
        observer.disconnect()
        marks.dom = performance.now()
        // Force the first outstanding layout explicitly in this diagnostic.
        marks.height = container.scrollHeight
        marks.layout = performance.now()
        requestAnimationFrame(() => {
          marks.frame = performance.now()
          requestAnimationFrame(() => { marks.second = performance.now() })
        })
      })
      observer.observe(container, { childList: true, subtree: true })
      marks.request = performance.now()
      ipc.send('mt::open-file', path, {})
      return marks
    }, file)
    await page.waitForFunction(n =>
      document.querySelectorAll('.editor-component .mu-paragraph-content').length === n,
    sample.size - 1 + (sample.paragraphs ?? sample.items))
    await settle(page)
    const after = await metrics()
    const rendering: Marks = {}
    for (const key of ['LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount']) {
      const delta = after[key] - before[key]
      assert(Number.isFinite(delta) && delta >= 0, 'Invalid render counters for ' + key)
      rendering[key] = delta
    }
    const p = await probe.jsonValue()
    await probe.dispose()
    let times: number[] = []
    const opening = await collect(marks => { times = marks })
    const h = await clock.read('open', ['entry', 'locked', 'read', 'loaded', 'flushed', 'send', 'sent'])
    ordered(p, ['request', 'update', 'opened', 'dom', 'layout', 'frame', 'second'])
    assert(p.height > 0 && times[0] >= p.update && p.dom >= times[7], JSON.stringify({ p, times }))
    assert(h.entry >= p.request - clock.uncertaintyMs && h.send <= p.update + clock.uncertaintyMs)
    const active = await state(page)
    assert.equal(active.name, file)
    assert.equal(active.text, content)
    assert(!active.dirty)
    assert.equal(await page.locator('.editor-component li').count(), sample.items)
    rows.push({
      label: sample.label, host: h, page: p, times, rendering,
      durations: {
        ingressMs: h.entry - p.request, dispatchAndLockMs: h.locked - h.entry,
        resolveMs: h.read - h.locked, readMs: h.loaded - h.read, flushMs: h.flushed - h.loaded,
        registerMs: h.send - h.flushed, sendMs: h.sent - h.send, toStoreMs: p.update - h.send,
        beforeParseMs: times[0] - p.update, ...opening, afterMountMs: p.dom - times[7],
        styleMs: rendering.RecalcStyleDuration * 1000, layoutMs: rendering.LayoutDuration * 1000,
        remainingLayoutMs: p.layout - p.dom, firstFrameMs: p.frame - p.layout, nextFrameMs: p.second - p.frame,
        totalMs: p.second - p.request
      }
    })
  }
  await cdp.detach()
  return rows
}

const main = async() => {
  const [output, exe, mode, repeats = '8', ...rest] = process.argv.slice(2)
  assert(isAbsolute(output) && isAbsolute(exe) && !rest.length)
  assert(mode === 'search' || mode === 'open')
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(local) || local.startsWith('..' + sep))
  const rounds = Number(repeats)
  assert(Number.isSafeInteger(rounds) && rounds > 0)
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'host-' + mode + '-'))
  console.log(root)
  const project = join(root, 'project')
  const names = mode === 'search' ? searchFixture(project, 1000) : []
  const report = { mode, rounds, sha256: sha256(exe), windows: [] as unknown[] }
  process.env.MDRE_TEST_TIMINGS = '1'
  for (let round = 0; round < rounds; round++) {
    const profile = join(root, String(round))
    mkdirSync(profile)
    markWindowsProfile(profile)
    writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
      language: 'en', autoSave: false, openFolderInNewWindow: false, openFilesInNewWindow: false
    }))
    const host = await startPortable(exe, 'tauri', profile, mode === 'search' ? [project] : [])
    const { page } = host
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    try {
      const clock = await connect(host)
      const viewport = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])
      const samples = mode === 'search' ? await searchRows(page, clock, names) : await openRows(page, clock, profile, round)
      assert.deepEqual(errors, [])
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]), viewport)
      report.windows.push({ round, viewport, uncertaintyMs: clock.uncertaintyMs, samples })
      console.log(round, samples.length, 'samples, clock uncertainty ±', clock.uncertaintyMs, 'ms')
      writeFileSync(join(root, 'timings.json'), JSON.stringify(report, null, 2))
    } finally {
      await host.close()
    }
  }
  console.log('PASS', mode, rounds, 'windows')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
