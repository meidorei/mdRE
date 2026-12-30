// tsx test/parity/inputTimings.ts <external directory> <tauri.exe> [windows] [1000|10000] [--compile|--vsync]
// Compare the very same characters in the same window before and after a save.
// All markers are page-local except for the automation durations.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'
import { openBenchmarkFile, settle, showBenchmarkTabs, state, until } from './editor'
import { handlerCompilation, observeCompilation } from './inputCompilation'
import { fixture, observeInputs } from './muyaBench'
import { paragraphs, sha256 } from './muyaComparison'
import { emulatedRatio, markWindowsProfile, startPortable } from './webview'
import { observeVSync } from './webviewTrace'

type Probe = '--compile' | '--vsync' | undefined

const sequence = (round: number) => {
  const choices = ['汉', '📝', '𠮷', '✎']
  const keys = [{ char: '测', kind: 'lead' }]
  for (let i = 0; i < choices.length * 4; i++) {
    const char = choices[(round + i) % choices.length]
    keys.push(
      { char: '参', kind: 'ordinary' }, { char: '考', kind: 'ordinary' },
      { char, kind: 'marker' }, { char: '文', kind: 'after-' + char }, { char: '字', kind: 'ordinary' }
    )
  }
  return keys
}

const observeWindow = async(page: Page) => page.evaluateHandle(() => {
  const controller = new AbortController()
  const { signal } = controller
  const fonts = [{ at: performance.now(), status: document.fonts.status, event: 'initial' }]
  for (const event of ['loading', 'loadingdone', 'loadingerror']) {
    document.fonts.addEventListener(event, () => {
      fonts.push({ at: performance.now(), status: document.fonts.status, event })
    }, { signal })
  }
  const focus = [{ at: performance.now(), visible: !document.hidden, focused: document.hasFocus() }]
  for (const [target, type] of [[document, 'visibilitychange'], [window, 'blur'], [window, 'focus']] as const) {
    target.addEventListener(type, () => {
      focus.push({ at: performance.now(), visible: !document.hidden, focused: document.hasFocus() })
    }, { signal })
  }
  const frames: number[] = []
  const timers: number[] = []
  const [tick] = [() => {
    frames.push(performance.now())
    if (!signal.aborted) requestAnimationFrame(tick)
  }]
  requestAnimationFrame(tick)
  const timer = setInterval(() => timers.push(performance.now()), 16)
  // The shortcut handler stops keydown propagation. Measure from the
  // actual save IPC after the editor flush, and keep total time separately.
  const requests: number[] = []
  const ipc = window.electron.ipcRenderer
  const invoke = ipc.invoke
  ipc.invoke = new Proxy(invoke, {
    apply(target, receiver, args) {
      if (args[0] === 'mt::state::save-document') requests.push(performance.now())
      return Reflect.apply(target, receiver, args)
    }
  })
  const saves: { at: number; markdown: string }[] = []
  const off = ipc.on('mt::state::document-saved', (_, saved) => {
    saves.push({ at: performance.now(), markdown: saved.savedMarkdown })
  })
  return {
    requests,
    saves,
    finish() {
      ipc.invoke = invoke
      off()
      controller.abort()
      clearInterval(timer)
      return { frames, timers, fonts, focus, at: performance.now(), status: document.fonts.status }
    }
  }
})

const exercise = async(page: Page, file: string, round: number, size: 1000 | 10000, probe: Probe) => {
  const { first, content } = fixture({ size, label: '正文', items: 0 })
  writeFileSync(file, content, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await page.waitForFunction(({ selector, size }) => document.querySelectorAll(selector).length === size,
    { selector: paragraphs, size })
  const top = page.locator(paragraphs).first()
  assert.equal(await top.innerText(), first)
  await top.click()
  await page.keyboard.press('End')
  await settle(page)

  const keys = sequence(round)
  const stopTrace = probe === '--compile' ? await observeCompilation(page)
    : probe === '--vsync' ? await observeVSync(page) : undefined
  const windowProbe = await observeWindow(page)
  const batches = []
  let value = first
  let expected = ''
  for (let batch = 0; batch < 4; batch++) {
    const collect = await observeInputs(page)
    const automation: { char: string; kind: string; insertMs: number; totalMs: number }[] = []
    for (const key of keys) {
      const start = performance.now()
      await page.keyboard.insertText(key.char)
      const insertMs = performance.now() - start
      await settle(page)
      automation.push({ ...key, insertMs, totalMs: performance.now() - start })
      value += key.char
    }
    let markers: number[][] = []
    const phases = await collect(keys.length, stamps => { markers = stamps })
    const inputs = phases.map((row, i) => ({ ...automation[i], ...row, markers: markers[i] }))
    assert.equal(await top.innerText(), value)
    const active = await state(page)
    expected = content.replace(first, value).replace(/\n\n$/, '\n')
    assert(active.name === file && active.dirty && active.text === expected)
    const start = performance.now()
    await page.keyboard.press('Control+s')
    await page.waitForFunction(() => !!document.querySelector('.tabs-container li.active:not(.unsaved)'))
    const saveMs = performance.now() - start
    const reply = await windowProbe.evaluate(({ saves, requests }, batch) => {
      if (requests.length !== batch + 1 || saves.length !== batch + 1) {
        throw new Error('Expected one save per Ctrl+S, got ' + requests.length + ' calls, ' + saves.length + ' events')
      }
      return { request: requests[batch], ...saves[batch] }
    }, batch)
    assert(reply.at >= reply.request && reply.markdown === expected, 'Unexpected save acknowledgement')
    assert.equal((await state(page)).dirty, false)
    assert(readFileSync(file).equals(Buffer.from(expected)), 'Saved bytes differ')
    batches.push({
      batch, inputs, saveMs, request: reply.request, reply: reply.at, replyMs: reply.at - reply.request, sha256: sha256(file)
    })
  }
  const observation = await windowProbe.evaluate(({ finish }) => finish())
  await windowProbe.dispose()
  const trace = stopTrace ? await stopTrace() : undefined
  assert(observation.frames.length && observation.timers.length)
  assert(observation.fonts.every(f => f.event !== 'loadingerror'))
  assert(observation.focus.every(s => s.visible && s.focused), 'Window lost focus')
  assert(batches.every(b => b.inputs.every(i => i.focused && i.visible)))
  await page.keyboard.press('Control+w')
  await until(page, 'closed', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopened bytes', s => s.name === file && s.text === expected && !s.dirty)
  assert.equal(await top.innerText(), value)
  if (trace && 'spans' in trace) {
    for (const { inputs } of batches) {
      for (const input of inputs) {
        const [, , start, end] = input.markers
        Object.assign(input, handlerCompilation(trace.spans, start, end))
      }
    }
    return { round, batches, observation, compilation: trace }
  }
  return { round, batches, observation, vsync: trace }
}

const main = async() => {
  const args = process.argv.slice(2)
  const option = args.at(-1)
  const probe = option === '--compile' || option === '--vsync' ? option : undefined
  if (probe) args.pop()
  const [output, exe, repeats = '8', length = '1000', ...extra] = args
  assert(output && exe && !extra.length && isAbsolute(output) && isAbsolute(exe))
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(local) || local.startsWith('..' + sep))
  const rounds = Number(repeats)
  const size = Number(length)
  assert(Number.isSafeInteger(rounds) && rounds > 0 && (size === 1000 || size === 10000))
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'input-' + (probe ? probe.slice(2) + '-' : '') + size + '-'))
  console.log(root)
  const report = { rounds, size, sha256: sha256(exe), windows: [] as unknown[] }
  for (let round = 0; round < rounds; round++) {
    const directory = join(root, String(round))
    const profile = join(directory, 'profile')
    mkdirSync(profile, { recursive: true })
    markWindowsProfile(profile)
    writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
      language: 'zh-CN', autoSave: false, openFilesInNewWindow: false, startUpAction: 'restoreAll'
    }))
    const host = await startPortable(exe, 'tauri', profile)
    const { page } = host
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    try {
      const viewport = () => page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])
      const initial = await viewport()
      const screen = await page.context().newCDPSession(page)
      await screen.send('Emulation.setDeviceMetricsOverride', {
        width: 1200, height: 800, deviceScaleFactor: 1, mobile: false
      })
      await showBenchmarkTabs(page)
      await delay(400)
      const display = await viewport()
      assert.deepEqual(display, [1200, 800, emulatedRatio(initial[2], 1)])
      const row = await exercise(page, join(directory, '正文.md'), round, size, probe)
      assert.deepEqual(await viewport(), display)
      assert.deepEqual(errors, [])
      report.windows.push({ initial, display, ...row })
      writeFileSync(join(root, 'timings.json'), JSON.stringify(report))
      console.log('PASS', round, row.batches.length, 'sequences')
    } finally {
      await host.close()
    }
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
