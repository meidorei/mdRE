// Compare two Tauri releases on the same WebView2 runtime, without injecting
// a profiler by default. Run on an idle desktop. All edits target generated files.
// tsx test/parity/myreBench.ts <external directory> <before.exe> <after.exe> [rounds] [group] [--events|--open|--save]
import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { Page } from 'playwright'
import type { MyRE } from '@myre/core'
import { benchmarkDirectory } from './benchPaths'
import { openBenchmarkFile, settle, showBenchmarkTabs, state } from './editor'
import { measureSave } from './saveTimings'
import { emulatedRatio, markWindowsProfile, startPortable } from './webview'

type Edition = 'before' | 'after'
type Size = 1000 | 10000
type Example = {
  size: Size
  label: string
  replacement?: string
  saved?: string
  items: number
  paragraphs?: number
  fences?: number
  headings?: number
  replies?: string[]
  sectionSize?: 10 | 100
  editAt?: 'heading' | 'middle'
}

const original: Example[] = ([1000, 10000] as const).map(size => ({ size, label: '正文', items: 0 }))
const standard = original.concat(original.map(({ size }) => ({
  size, label: '续行', items: 1, replacement: '- 记录 📝\n  续行'
})))

const lists: Example[] = [
  { size: 10000, label: '空项', replacement: '- foo\n- \n- bar', items: 3 },
  { size: 10000, label: '子项分段', replacement: '- a\n  - b\n\n  - c\n- d', items: 4 },
  { size: 10000, label: '制表符', replacement: '- a\n\t\n- b', saved: '- a\n\n- b', items: 2 },
  { size: 10000, label: '相邻列表', replacement: '- foo\n- bar\n+ foobar\n+ baz', items: 4 }
]

// Both writers normalize whitespace. Check against a fixed Markdown result,
// then compare the actual bytes across builds and rounds.
const indent: Example[] = [
  {
    size: 10000, label: '子项制表符', items: 4,
    replacement: '- 甲📝\n\t- 子项\n\t  - 末级\n- 乙', saved: '- 甲📝\n  - 子项\n    - 末级\n- 乙'
  },
  {
    size: 10000, label: '空项续行', items: 3,
    replacement: '- first\n-\n  今天📝\n  inner\n- last', saved: '- first\n- 今天📝\n  inner\n- last'
  },
  {
    size: 10000, label: '空行子项', items: 4,
    replacement: '1. 甲\n   \n   - 子项\n   - 同级\n2. 乙', saved: '1. 甲\n\n   - 子项\n   - 同级\n\n2. 乙'
  },
  {
    size: 10000, label: '段落中断', items: 2, paragraphs: 3,
    replacement: '正文📝\n- 甲\n- 乙\n# 结束', saved: '正文📝\n\n- 甲\n- 乙\n\n# 结束'
  }
]

const quotes: Example[] = [
  {
    size: 10000, label: '引用标题', items: 0,
    replacement: '> ## 计划📝\n> 正文', saved: '> ## 计划📝\n>\n> 正文'
  },
  {
    size: 10000, label: '引用换标记', items: 2,
    replacement: '> - 甲\n> + 乙\n> # 结束', saved: '> - 甲\n> + 乙\n>\n> # 结束'
  },
  {
    size: 10000, label: '引用有序列表', items: 2, paragraphs: 3,
    replacement: '> 正文\n> 1. 甲\n> 2. 乙\n> ## 完成', saved: '> 正文\n>\n> 1. 甲\n> 2. 乙\n>\n> ## 完成'
  },
  {
    size: 10000, label: '引用子项', items: 3, paragraphs: 4,
    replacement: '> ## 检查\n> 正文\n> - 甲\n>   - 子项\n> - 乙',
    saved: '> ## 检查\n>\n> 正文\n>\n> - 甲\n>   - 子项\n> - 乙'
  }
]

const loose: Example[] = [
  {
    size: 10000, label: '项内分段', items: 1, paragraphs: 2,
    replacement: '- 项目📝\n\n  补充说明\n  第二行'
  },
  {
    size: 10000, label: '任务分段', items: 2, paragraphs: 3,
    replacement: '- [x] 发布\n\n  说明📝\n- [ ] 复核', saved: '- [x] 发布\n\n  说明📝\n\n- [ ] 复核'
  },
  {
    size: 10000, label: '嵌套项内分段', items: 3, paragraphs: 4,
    replacement: '- 计划\n  - 任务\n\n    细节📝\n- 结束'
  },
  {
    size: 10000, label: '引用项内分段', items: 3, paragraphs: 5,
    replacement: '> 12. 甲\n>\n>     详情📝\n>\n>     记录\n> 13. 乙\n> 14. 丙',
    saved: '> 12. 甲\n>\n>     详情📝\n>\n>     记录\n>\n> 13. 乙\n>\n> 14. 丙'
  }
]

const itemQuotes: Example[] = [
  {
    size: 10000, label: '项首引用', items: 2, paragraphs: 2,
    replacement: '1. > 复核📝\n   > 保留原文\n2. 结束'
  },
  {
    size: 10000, label: '段后引用', items: 2, paragraphs: 3,
    replacement: '* foo\n\n  > This is a blockquote\n  > inside a list item.\n\n* bar'
  },
  {
    size: 10000, label: '任务项引用', items: 2, paragraphs: 4,
    replacement: '- [x] 核对\n  > 结论📝\n- [ ] 提交\n  > 草稿'
  },
  {
    size: 10000, label: '引用内列表引文', items: 3, paragraphs: 5,
    replacement: '> - 介绍\n>   > 一\n>   > 二📝\n> - 摘要\n>   > 三\n> - 结束'
  }
]

const itemFences: Example[] = [
  {
    size: 10000, label: '项首围栏', items: 2, paragraphs: 1, fences: 1,
    replacement: '- ```text\n  项首📝\n  ```\n- 完成'
  },
  {
    size: 10000, label: '段后围栏', items: 2, paragraphs: 2, fences: 1,
    replacement: '- Run the tests:\n  ```sh\n  pnpm test\n  ```\n- Done'
  },
  {
    size: 10000, label: '任务项代码', items: 2, paragraphs: 3, fences: 1,
    replacement: '- [x] 检查\n  ~~~~txt\n    记录📝  \n  ~~~~\n  结束\n- [ ] 复查'
  },
  {
    size: 10000, label: '引用内子项代码', items: 3, paragraphs: 4, fences: 1,
    replacement: '> - 说明\n>   - 执行\n>     ```sh\n>     echo 📝\n>     ```\n>     复核\n> - 结束'
  }
]

const itemHeadings: Example[] = [
  {
    size: 10000, label: '项首标题', items: 2, paragraphs: 1, headings: 1,
    replacement: '- ## 审阅📝\n- 结束'
  },
  {
    size: 10000, label: '段后标题', items: 2, paragraphs: 2, headings: 1,
    replacement: '- Intro\n  ## Sub\n- Next'
  },
  {
    size: 10000, label: '任务项标题', items: 2, paragraphs: 3, headings: 1,
    replacement: '- [x] 任务\n  ### 细节 ###\n  说明📝\n- [ ] 下一项'
  },
  {
    size: 10000, label: '引用内子项标题', items: 3, paragraphs: 4, headings: 1,
    replacement: '> - 计划\n>   - 执行\n>     #### 结果📝\n>     复核\n> - 归档'
  }
]

const afterQuote: Example[] = [
  {
    size: 10000, label: '项首引用后正文', items: 2, paragraphs: 3, replies: ['回到正文'],
    replacement: '- > 摘录📝\n  > 引文续行\n\n  回到正文\n- 结束',
    saved: '- > 摘录📝\n  > 引文续行\n\n  回到正文\n\n- 结束'
  },
  {
    size: 10000, label: '两次引用后正文', items: 2, paragraphs: 6, replies: ['分析', '结论'],
    replacement: '1. 背景\n   > 首条📝\n\n   分析\n   > 次条\n\n   结论\n2. 后续',
    saved: '1. 背景\n\n   > 首条📝\n\n   分析\n\n   > 次条\n\n   结论\n\n2. 后续'
  },
  {
    size: 10000, label: '任务引用后正文', items: 2, paragraphs: 4, replies: ['复核📝'],
    replacement: '- [x] 计划\n  > 前提\n\n  复核📝\n- [ ] 执行',
    saved: '- [x] 计划\n\n  > 前提\n\n  复核📝\n\n- [ ] 执行'
  },
  {
    size: 10000, label: '嵌套引用后正文', items: 3, paragraphs: 5, replies: ['说明'],
    replacement: '> - 工作\n>   - 子项\n>     > 依据📝\n>\n>     说明\n> - 完成',
    saved: '> - 工作\n>   - 子项\n>\n>     > 依据📝\n>\n>     说明\n> - 完成'
  }
]

const outline: Example[] = [
  { size: 1000, label: '10个标题', items: 0, sectionSize: 100 },
  { size: 10000, label: '100个标题', items: 0, sectionSize: 100 },
  { size: 1000, label: '100个标题', items: 0, sectionSize: 10 },
  { size: 10000, label: '1000个标题', items: 0, sectionSize: 10 }
]

const rename: Example[] = outline.map(example => ({
  ...example, label: '改名-' + example.label, editAt: 'heading'
}))

const middle: Example[] = outline.map(example => ({
  ...example, label: '文中-' + example.label, editAt: 'middle'
}))

const groups = {
  standard, lists, indent, quotes, loose, outline, rename, middle,
  'item-quotes': itemQuotes, 'item-fences': itemFences, 'item-headings': itemHeadings, 'after-quote': afterQuote
}
const isGroup = (name: string): name is keyof typeof groups => Object.hasOwn(groups, name)

// Both releases see the same order. Each pair of rounds swaps which binary
// runs first, then the next list moves to the front. Eight rounds cover all
// four positions in both orders. Adjacent documents have distinct block counts.
export const examples = (group: keyof typeof groups, round: number) => {
  if (group === 'standard') return standard
  const cases = groups[group]
  const first = Math.floor(round / 2) % cases.length
  return cases.slice(first).concat(cases.slice(0, first))
}

const processMemory = async(pid: number) => {
  const { stdout } = await promisify(execFile)('pwsh.exe', [
    '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/memory.ps1'), String(pid)
  ], { windowsHide: true, timeout: 18000 })
  const { processes, privateWorkingSet } = JSON.parse(stdout)
  assert(Number.isSafeInteger(processes) && processes > 1, 'Missing WebView2 children')
  assert(Number.isSafeInteger(privateWorkingSet) && privateWorkingSet > 0)
  return { processes, privateWorkingSet }
}

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
// Preserve the plain fixtures and input order used by bench.ts. In the
// second pair exactly one paragraph becomes a list item with a soft wrap.
export const fixture = ({ size, replacement, sectionSize }: Example) => {
  const paragraph = (i: number) => size === 1000 ? 'Small document' : 'paragraph ' + i
  const lines = Array.from({ length: size }, (_, i) => paragraph(i))
  if (replacement) lines[Math.floor(size / 2)] = replacement
  if (sectionSize) {
    // Keep the first paragraph available for the same input as the plain fixtures.
    for (let i = 1; i < size; i += sectionSize) {
      lines[i] = `## 第${i}节 **记录** 📝 详情\n\n${lines[i]}`
    }
  }
  const content = lines.join('\n\n') + (size === 1000 ? '\n\n' : '')
  const text = size === 1000 ? '测试输入中文内容以及表情📝共三十次连续输入操作用于计时' : '中文测试文档内容与输入📝'
  return { first: paragraph(0), content, text }
}

// In the isolated test window, time the synchronous parse and live tree
// replacement separately. The latter excludes subsequent style and paint.
export const observeOpening = async(page: Page) => {
  const probe = await page.evaluateHandle(() => {
    // The comparison executable can predate the engine rename.
    type Content = HTMLElement & {
      __MYRE_BLOCK__?: MyRE['editor']['activeContentBlock']
      __MUYA_BLOCK__?: { muya: MyRE }
    }
    const node = document.querySelector<Content>('.mu-editor .mu-paragraph-content')
    const editor = (node?.__MYRE_BLOCK__?.myRE ?? node?.__MUYA_BLOCK__?.muya)?.editor
    if (!editor?.scrollPage) throw new Error('Missing live MyRE editor')
    const { jsonState, scrollPage, inlineEngine } = editor
    if (Object.hasOwn(jsonState, 'markdownToState') || Object.hasOwn(scrollPage, 'updateState') ||
      Object.hasOwn(scrollPage, 'empty') || Object.hasOwn(inlineEngine, 'buildDocument')) {
      throw new Error('Unexpected existing open probe')
    }
    const parse = jsonState.markdownToState
    const mount = scrollPage.updateState
    const empty: unknown = Reflect.get(scrollPage, 'empty')
    if (typeof empty !== 'function') throw new Error('Missing block disposal method')
    const build = inlineEngine.buildDocument
    const times: number[] = []
    jsonState.markdownToState = markdown => {
      if (times.length !== 0) throw new Error('Unexpected additional document parse')
      times.push(performance.now())
      const state = parse.call(jsonState, markdown)
      times.push(performance.now())
      return state
    }
    scrollPage.updateState = state => {
      if (times.length !== 2) throw new Error('Unexpected tree replacement order')
      times.push(performance.now())
      mount.call(scrollPage, state)
      times.push(performance.now())
    }
    // Use the same boundaries even when a release batches DOM insertion.
    Object.defineProperty(scrollPage, 'empty', {
      configurable: true,
      value() {
        if (times.length !== 3) throw new Error('Unexpected block disposal order')
        times.push(performance.now())
        empty.call(scrollPage)
        times.push(performance.now())
      }
    })
    inlineEngine.buildDocument = <T>(create: () => T): T => {
      if (times.length !== 5) throw new Error('Unexpected block creation order')
      times.push(performance.now())
      const blocks = build.call(inlineEngine, create) as T
      times.push(performance.now())
      return blocks
    }
    return { jsonState, scrollPage, inlineEngine, times }
  })
  return async(record?: (times: number[]) => void) => {
    const times = await probe.evaluate(({ jsonState, scrollPage, inlineEngine, times }) => {
      // All originals are inherited. Restore them before editing.
      Reflect.deleteProperty(jsonState, 'markdownToState')
      Reflect.deleteProperty(scrollPage, 'updateState')
      Reflect.deleteProperty(scrollPage, 'empty')
      Reflect.deleteProperty(inlineEngine, 'buildDocument')
      return times
    })
    await probe.dispose()
    assert.equal(times.length, 8, 'Expected one parse and one live tree replacement')
    assert(times.every((ms, i) => Number.isFinite(ms) && (!i || ms >= times[i - 1])))
    record?.(times)
    return {
      parseMs: times[1] - times[0], mountMs: times[7] - times[2],
      disposeMs: times[4] - times[3], createMs: times[6] - times[5], attachMs: times[7] - times[6]
    }
  }
}

// Diagnostic runs only. Record page-local intervals without adding a protocol
// round trip per character. These callbacks cannot measure GPU presentation.
export const observeInputs = async(page: Page) => {
  const probe = await page.evaluateHandle(() => {
    const controller = new AbortController()
    const { signal } = controller
    const editor = document.querySelector('.editor-component.mu-editor')
    if (!editor) throw new Error('Missing active editor')
    // Record transitions instead of querying focus or layout in every input
    // handler. A window can lose and regain focus between two frame callbacks.
    const changes = [{ at: performance.now(), visible: !document.hidden, focused: document.hasFocus() }]
    for (const [target, type] of [[document, 'visibilitychange'], [window, 'blur'], [window, 'focus']] as const) {
      target.addEventListener(type, () => {
        changes.push({ at: performance.now(), visible: !document.hidden, focused: document.hasFocus() })
      }, { signal })
    }
    if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) throw new Error('Missing long task timing')
    const tasks: PerformanceEntry[] = []
    const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()))
    observer.observe({ type: 'longtask' })
    const rows: number[][] = []
    for (const type of ['beforeinput', 'input']) {
      window.addEventListener(type, event => {
        if (!(event.target instanceof Node) || !editor.contains(event.target)) return
        if (type === 'beforeinput') rows.push([performance.now()])
        else rows.at(-1)?.push(performance.now())
      }, { capture: true, signal })
    }
    window.addEventListener('beforeinput', event => {
      if (event.target instanceof Node && editor.contains(event.target)) rows.at(-1)?.push(performance.now())
    }, { signal })
    editor.addEventListener('input', () => {
      const row = rows.at(-1)
      if (!row) return
      queueMicrotask(async() => {
        row.push(performance.now())
        await document.fonts.ready
        row.push(performance.now())
        for (let i = 0; i < 2; i++) {
          row.push(await new Promise<number>(resolve => requestAnimationFrame(() => resolve(performance.now()))))
        }
      })
    }, { signal })
    return { controller, rows, changes, observer, tasks }
  })
  return async(count: number, record?: (stamps: number[][]) => void) => {
    const { rows, changes, intervals } = await probe.evaluate(({ controller, rows, changes, observer, tasks }) => {
      controller.abort()
      tasks.push(...observer.takeRecords())
      observer.disconnect()
      const intervals = tasks.map(task => [task.startTime, task.startTime + task.duration])
      return { rows, changes, intervals }
    })
    await probe.dispose()
    assert.equal(rows.length, count, 'Expected one beforeinput per character')
    record?.(rows)
    return rows.map((row, i) => {
      assert.equal(row.length, 7, 'Missing input or frame marker')
      assert(row.every((ms, j) => Number.isFinite(ms) && (!j || ms >= row[j - 1])))
      const [before, bubbled, input, handled, fonts, first, second] = row
      const gapMs = i ? before - rows[i - 1][6] : undefined
      assert(gapMs === undefined || gapMs >= 0, 'Overlapping input samples')
      const states = changes.filter(({ at }, j) => at <= second && (changes[j + 1]?.at ?? Infinity) > before)
      assert(states.length, 'Missing window state for input')
      const longTaskMs = intervals.reduce((sum, [start, end]) =>
        sum + Math.max(0, Math.min(end, second) - Math.max(start, before)), 0)
      return {
        visible: Number(states.every(s => s.visible)), focused: Number(states.every(s => s.focused)), longTaskMs,
        gapMs, beforeMs: input - before, beforeHandlerMs: bubbled - before, editMs: input - bubbled,
        handlerMs: handled - input, fontsMs: fonts - handled,
        firstFrameMs: first - fonts, nextFrameMs: second - first, pageMs: second - before
      }
    })
  }
}

export const exercise = async(page: Page, directory: string, example: Example, option?: '--events' | '--open' | '--save') => {
  const { size, label, items, paragraphs = Math.max(1, items) } = example
  const name = String(size) + '-' + label
  const file = join(directory, name + '.md')
  const wrapped = label === '续行'
  const { first, content, text } = fixture(example)
  writeFileSync(file, content, { flag: 'wx' })
  const measureOpening = option === '--open' ? await observeOpening(page) : undefined
  const start = performance.now()
  await openBenchmarkFile(page, file)
  await page.waitForFunction(n =>
    document.querySelectorAll('.editor-component .mu-paragraph-content').length === n, size - 1 + paragraphs)
  await settle(page)
  const openMs = performance.now() - start
  const opening = await measureOpening?.()
  const body = page.locator('.editor-component .mu-paragraph-content')
  const top = body.first()
  assert.equal(await top.innerText(), first)
  if (items) assert.equal(await page.locator('.mu-editor li').count(), items)
  if (example.fences) assert.equal(await page.locator('.mu-editor li pre.mu-fenced-code').count(), example.fences)
  if (example.headings) assert.equal(await page.locator('.mu-editor li :is(h1,h2,h3,h4,h5,h6)').count(), example.headings)
  if (example.replies) {
    assert.deepEqual(await page.locator('.mu-editor li > blockquote + p .mu-paragraph-content').allInnerTexts(), example.replies)
  }
  if (wrapped) assert.equal(await page.locator('.mu-editor li').filter({ hasText: '续行' }).count(), 1)
  // The first paragraph sits before the first heading. Pick a paragraph
  // inside a chapter in both layouts, clear of the 96-paragraph boundary.
  const position = example.editAt === 'middle' ? size / 2 - 6 : 0
  const editHeading = example.editAt === 'heading'
  const target = editHeading ? page.locator('.editor-component h2').first() : body.nth(position)
  if (position) await target.scrollIntoViewIfNeeded()
  await target.click()
  await page.keyboard.press('End')
  await settle(page)

  const collect = option === '--events' ? await observeInputs(page) : undefined
  const events = []
  let previous = ''
  for (const char of text) {
    const kind = !previous ? 'first' : char === '📝' ? 'emoji' : previous === '📝' ? 'afterEmoji' : 'ordinary'
    const at = performance.now()
    await page.keyboard.insertText(char)
    const insertMs = performance.now() - at
    await settle(page)
    events.push({ kind, insertMs, totalMs: performance.now() - at })
    previous = char
  }
  const phases = await collect?.(events.length)
  assert.equal(await top.innerText(), example.editAt ? first : first + text, 'Unexpected first paragraph of ' + name)
  const snapshot = await state(page)
  assert(snapshot.dirty && snapshot.name === file)
  const saved = example.saved && example.replacement ? content.replace(example.replacement, example.saved) : content
  let changed: string
  if (position) {
    // The small fixture has identical paragraphs. Count the intervening
    // headings so editing another occurrence cannot pass the byte check.
    assert(example.sectionSize)
    const blocks = saved.split('\n\n')
    const index = position + Math.ceil(position / example.sectionSize)
    assert.equal(blocks[index], size === 1000 ? first : 'paragraph ' + position)
    blocks[index] += text
    assert.equal(await target.innerText(), blocks[index])
    changed = blocks.join('\n\n')
  } else {
    const edited = editHeading ? '## 第1节 **记录** 📝 详情' : first
    assert(saved.includes(edited), 'Missing edit target in ' + name)
    changed = saved.replace(edited, edited + text)
  }
  // The small fixture ends in a blank line. MyRE writes one final LF.
  // The 10k fixtures have no final LF and must retain that choice.
  const expected = changed.replace(/\n\n$/, '\n')
  assert.equal(snapshot.text, expected)
  const save = await measureSave(page, expected, option === '--save')
  assert.equal((await state(page)).dirty, false)
  assert.equal(readFileSync(file, 'utf8'), expected)
  if (example.sectionSize) {
    // Inspect the outline only after all timed operations, including the first edit.
    const headings = await top.evaluate(node => {
      const myRE: MyRE = Reflect.get(node, '__MYRE_BLOCK__')?.myRE ?? Reflect.get(node, '__MUYA_BLOCK__')?.muya
      return myRE.getTOC()
    })
    assert.equal(headings.length, size / example.sectionSize)
    assert.equal(new Set(headings.map(h => h.slug)).size, headings.length)
    for (const [index, heading] of headings.entries()) {
      const prefix: string = `第${1 + index * example.sectionSize}节`
      const suffix = editHeading && index === 0 ? text : ''
      assert.equal(heading.lvl, 2)
      assert.equal(heading.content, prefix + ' 记录 📝 详情' + suffix)
      assert.equal(heading.contentHtml, prefix + ' <strong>记录</strong> 📝 详情' + suffix)
      assert.equal(heading.githubSlug, prefix + '-记录-详情' + suffix.replaceAll('📝', ''))
    }
    if (editHeading) {
      const labels = page.locator('.side-bar-toc .el-tree-node__label')
      assert.deepEqual(await labels.allTextContents(), headings.map(heading => heading.content))
      assert.equal(await labels.first().locator('strong').innerText(), '记录')
    }
  }
  return {
    name, size, wrapped, ...(position ? { paragraphIndex: position } : {}),
    openMs, opening, events, phases, ...save, sha256: sha256(file)
  }
}

const main = async() => {
  const [output, before, after, count = '10', group = 'standard', option, ...extra] = process.argv.slice(2)
  assert(!extra.length && (option === undefined || option === '--events' || option === '--open' || option === '--save'))
  const trace = option === '--events'
  assert(isGroup(group))
  const rounds = Number(count)
  assert(Number.isInteger(rounds) && rounds > 0)
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(output) && (isAbsolute(local) || local.startsWith('..\\')))
  assert(isAbsolute(before) && isAbsolute(after))
  const programs = { before, after }
  const hashes = { before: sha256(before), after: sha256(after) }
  assert.notEqual(hashes.before, hashes.after, 'Choose two different programs')
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'myre-bench-'))
  const samples = []
  const saved = new Map<string, string>()
  console.log(root, hashes)
  for (let round = 0; round < rounds; round++) {
    const order: Edition[] = round % 2 ? ['after', 'before'] : ['before', 'after']
    for (const edition of order) {
      const directory = benchmarkDirectory(root, edition === 'after', round, rounds)
      const profile = join(directory, 'profile')
      mkdirSync(profile, { recursive: true })
      markWindowsProfile(profile)
      writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
        language: 'zh-CN', autoSave: false, openFilesInNewWindow: false, startUpAction: 'restoreAll'
      }))
      const host = await startPortable(programs[edition], 'tauri', profile)
      const { page } = host
      const errors: string[] = []
      const failures: unknown[] = []
      page.on('pageerror', error => errors.push(error.message))
      try {
        // Compare editor costs at identical dimensions even when a previous
        // host reserved a different frame inset. frames.ts verifies real bounds.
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
        const documents = examples(group, round)
        for (const example of documents) {
          const row = await exercise(page, directory, example, option)
          assert.deepEqual(errors, [])
          if (saved.has(row.name)) assert.equal(row.sha256, saved.get(row.name), 'Saved bytes differ for ' + row.name)
          saved.set(row.name, row.sha256)
          assert.deepEqual(await viewport(), display)
          // Sample the process tree once, outside all four timed operations.
          let memory: Awaited<ReturnType<typeof processMemory>> | undefined
          if (group === 'indent' && example === documents.at(-1)) {
            assert(host.child.pid)
            await delay(450)
            memory = await processMemory(host.child.pid)
          }
          samples.push({ round, edition, initial, display, ...row, ...memory })
          writeFileSync(join(root, 'measurements.json'), JSON.stringify({ hashes, group, rounds, trace, option, samples }))
          console.log(round, edition, row.name, row.openMs.toFixed(1), row.saveMs.toFixed(1), row.events.length)
        }
      } catch (error) {
        failures.push(error)
      } finally {
        // An assertion can leave a dirty tab. A failed close must not mask
        // the original editing failure or turn the partial run into a pass.
        await host.close().catch(error => { failures.push(error) })
      }
      if (failures.length === 1) throw failures[0]
      if (failures.length) throw new AggregateError(failures, `Failed to test and close ${edition} round ${round}`)
    }
  }
  assert.equal(samples.length, 8 * rounds)
  console.log('PASS', samples.length, 'documents with matching saved bytes')
}

if (require.main === module) {
  main().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
