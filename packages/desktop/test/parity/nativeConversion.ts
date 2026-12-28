// Run the real Windows menu and import paths. The optional reference reader
// belongs to the test driver and is never passed to the application.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { state, until } from './editor'
import { sessionDialogs } from './sessionDialogs'
import { launchWindowsSpec, windowsSession } from './specHost'
import { markWindowsProfile } from './webview'

async function main(): Promise<void> {
  const [exe, pandoc] = process.argv.slice(2)
  assert(exe && isAbsolute(exe) && (!pandoc || isAbsolute(pandoc)))
  const away = relative(resolve('../..'), tmpdir())
  assert(away.startsWith('..') || isAbsolute(away), 'Use a temporary directory outside the repository')
  const root = mkdtempSync(join(tmpdir(), 'mdre-native-export-'))
  const profile = join(root, 'profile')
  mkdirSync(profile)
  markWindowsProfile(profile)
  const current = join(root, 'current')
  mkdirSync(current)
  const source = join(current, '未保存的更改.md')
  const original = '# Export 文档\n\n段落内容\n\n- [x] 已整理\n- [ ] 待整理\n\n' +
    '保留**“强调”**格式。**来源：**2013年\n\n' +
    '==请核对== {+ 增写 +} [- 删写 -]\n\n>>>\n引用段落\n\n- 引用条目\n>>>\n'
  writeFileSync(source, original)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: 'zh-CN', autoSave: false, openFilesInNewWindow: false,
    cjkEmphasis: true, highlightSyntax: true, inlineDiff: true, multilineBlockquote: true
  }))
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.toUpperCase() !== 'MARKTEXT_PANDOC' && value !== undefined) env[key] = value
  }
  env.MDRE_TEST_ISOLATE_CLIPBOARD = '1'
  const { app, page } = await launchWindowsSpec(exe, profile, ['--debug', source], env)
  try {
    const docx = join(profile, '原生 Word.docx')
    const epub = join(profile, '原生图书.epub')
    const other = [
      ['OpenDocument (.odt)', 'odt'], ['RTF (.rtf)', 'rtf'], ['LaTeX (.tex)', 'tex'],
      ['reStructuredText (.rst)', 'rst'], ['Org mode (.org)', 'org'],
      ['MediaWiki (.wiki)', 'wiki'], ['Textile (.textile)', 'textile']
    ].map(([label, extension]) => ({ label, path: join(profile, '原生.' + extension) }))
    const missing = join(profile, '失败.docx')
    const dialogs = await sessionDialogs(app, { saves: [null, docx, epub, ...other.map(item => item.path), missing] })
    const paragraph = page.locator('.mu-editor .mu-paragraph-content').filter({ hasText: '段落内容' })
    await paragraph.waitFor()
    const tool = await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::pandoc::command'))
    assert.equal(tool.command, null, 'Expected an application with no external converter')
    assert.equal(tool.native, true)
    const items = await page.evaluate(async() => {
      const menu = await window.__mdreSpec.items()
      return menu.flatMap(item => item.submenu?.map(sub => sub.label) ?? [])
    })
    assert(items.includes('格式转换'), 'Missing built-in conversion menu: ' + items.join(', '))
    assert(!items.some(item => item?.includes('Pandoc')))
    const events: string[] = []
    await page.exposeFunction('recordConversion', (name: string) => { events.push(name) })
    await page.evaluate(() => {
      for (const name of ['mt::export-success', 'mt::pandoc-not-exists', 'mt::show-notification', 'mt::new-untitled-tab']) {
        window.__mdreSpec.incoming.set(name, release => {
          const driver = window as unknown as { recordConversion: (channel: string) => Promise<void> }
          void driver.recordConversion(name)
          release()
        })
      }
    })
    const choose = async(label: string): Promise<void> => {
      await page.evaluate(async name => {
        const items = await window.__mdreSpec.items()
        for (const item of items) {
          if (item.label === name && item.click) {
            item.click()
            return
          }
          if (item.submenu) items.push(...item.submenu)
        }
        throw new Error('Missing menu item ' + name)
      }, label)
    }
    // Keep original curly quotes for the CJK emphasis assertions.
    const read = (path: string) => execFileSync(pandoc, ['-s', path, '-t', 'markdown-smart'], {
      encoding: 'utf8', windowsHide: true
    })
    const waitForEvent = async(index: number, name: string) => {
      const deadline = Date.now() + 10000
      while (events.length <= index && Date.now() < deadline) await delay(30)
      assert.equal(events[index], name)
    }
    await choose('Word (.docx)')
    const deadline = Date.now() + 10000
    while (!await dialogs.waiting()) {
      assert(Date.now() < deadline, 'No save dialog')
      await delay(30)
    }
    assert(!existsSync(docx))
    await paragraph.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' 未保存甲')
    await choose('Word (.docx)')
    await waitForEvent(0, 'mt::export-success')
    if (pandoc) {
      const word = read(docx)
      assert.match(word, /段落内容 未保存甲/)
      assert.match(word, /\[x\] 已整理/)
      assert.match(word, /\[ \] 待整理/)
      assert.match(word, /\*\*“强调”\*\*/)
      assert.match(word, /\*\*来源：\*\*/)
      assert.match(word, /请核对.*增写.*删写/)
      assert(!word.includes('==请核对=='))
    }
    assert((await state(page)).dirty)
    await page.keyboard.press('Control+e')
    const focusSourceEnd = async(): Promise<void> => {
      await page.locator('.source-code .CodeMirror-lines').click()
      await page.locator('.source-code .CodeMirror-focused').waitFor()
      await page.keyboard.press('Control+End')
    }
    await focusSourceEnd()
    await page.keyboard.insertText('\n\n- [x] 已校对\n- [ ] 待校对\n\n| 章节 | 页数 |\n| --- | ---: |\n| 第一章 | 12 |\n\n源码末段乙')
    await choose('EPUB (.epub)')
    await waitForEvent(1, 'mt::export-success')
    if (pandoc) {
      const restored = read(epub)
      assert.match(restored, /段落内容 未保存甲/)
      // Pandoc reads the EPUB's HTML checkboxes as Unicode ballot boxes.
      assert.match(restored, /☒ 已整理/)
      assert.match(restored, /☐ 待整理/)
      assert.match(restored, /☒ 已校对/)
      assert.match(restored, /☐ 待校对/)
      assert.match(restored, /第一章\s+12/)
      assert.match(restored, /源码末段乙/)
    }
    for (const [i, format] of other.entries()) {
      await choose(format.label)
      await waitForEvent(i + 2, 'mt::export-success')
      const data = readFileSync(format.path)
      if (format.path.endsWith('.rtf')) assert(data.toString('ascii').startsWith('{\\rtf1'))
      else if (format.path.endsWith('.odt')) assert.equal(data.subarray(0, 2).toString(), 'PK')
      else assert(data.toString('utf8').includes('源码末段乙'))
    }
    await focusSourceEnd()
    await page.keyboard.insertText('\n\n![图](missing.png)')
    await choose('Word (.docx)')
    await waitForEvent(9, 'mt::show-notification')
    assert(!existsSync(missing))
    assert.equal(await dialogs.saveCount(), 11)
    assert.deepEqual(events, [...Array<string>(9).fill('mt::export-success'), 'mt::show-notification'])
    assert.equal(readFileSync(source, 'utf8'), original)
    assert((await state(page)).dirty)
    const imported = [docx, epub, ...other.filter(item => !item.path.endsWith('.rtf')).map(item => item.path)]
    for (const [ext, contents] of [
      ['html', '<h1>Export 文档</h1><p>导入正文</p>'],
      ['opml', '<opml version="2.0"><body><outline text="Export 文档" _note="导入正文"/></body></opml>'],
      ['dokuwiki', '====== Export 文档 ======\n导入正文'],
      ['latex', [
        '\\NewDocumentCommand{\\sample}{s o m}{\\IfBooleanTF{#1}{\\textbf{#3}}{#3}\\IfValueT{#2}{（#2）}}',
        '\\section{Export 文档}\\sample*[必读]{导入正文}'
      ].join('\n')],
      ['ltx', '\\section{Export 文档}\n导入正文'],
      ['rest', 'Export 文档\n=============\n\n导入正文']
    ]) {
      const file = join(root, '导入.' + ext)
      writeFileSync(file, contents)
      imported.push(file)
    }
    assert.equal(imported.length, 14)
    // Transfer real File objects through WebView2 and drop on the application's
    // own import target, including its deferred path-resolution callback.
    const dropDocument = async(path: string) => {
      const zone = page.locator('.import-dialog .drop-container')
      await zone.waitFor({ state: 'hidden' })
      const session = await page.context().newCDPSession(page)
      try {
        const data = { items: [], files: [path], dragOperationsMask: 1 }
        const hover = (x: number, y: number) =>
          session.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data })
        await session.send('Input.dispatchDragEvent', { type: 'dragEnter', x: 80, y: 80, data })
        // app.vue hides the dialog 300 ms after the last dragover. Keep the
        // drag active like a real pointer while the dialog animates in.
        const deadline = Date.now() + 3000
        let target: { x: number; y: number } | null = null
        while (!target && Date.now() < deadline) {
          await hover(80, 80)
          target = await zone.evaluateAll(nodes => {
            const node = nodes[0]
            if (!node) return null
            const box = node.getBoundingClientRect()
            const x = box.left + box.width / 2
            const y = box.top + box.height / 2
            return box.width && box.height && node.contains(document.elementFromPoint(x, y)) ? { x, y } : null
          })
          if (!target) await delay(30)
        }
        assert(target, 'No import drop target for ' + path)
        await hover(target.x, target.y)
        await session.send('Input.dispatchDragEvent', { type: 'drop', ...target, data })
      } finally {
        await session.detach()
      }
    }
    for (const [i, path] of imported.entries()) {
      const data = readFileSync(path)
      await dropDocument(path)
      await waitForEvent(10 + i, 'mt::new-untitled-tab')
      const deadline = Date.now() + 10000
      while ((await state(page)).tabs.length < i + 2 && Date.now() < deadline) await delay(30)
      const importedState = await state(page)
      assert.equal(importedState.tabs.length, i + 2, path)
      assert(importedState.dirty && !importedState.name, path)
      assert.match(importedState.text, /Export 文档/, path)
      assert.match(importedState.text, i < 8 ? /未保存甲/ : /导入正文/, path)
      if (path.endsWith('导入.latex')) assert(importedState.text.includes('**导入正文**（必读）'), path)
      if (i < 3) {
        const emphasized = path === epub
          ? '保留<strong>“强调”</strong>格式。<strong>来源：</strong>2013年'
          : '保留**“强调”**格式。**来源：**2013年'
        assert(importedState.text.includes(emphasized), path)
        assert.match(importedState.text, /<mark>请核对<\/mark>/, path)
        assert.match(importedState.text, /<ins class="idiff addition">\s*增写\s*<\/ins>/, path)
        assert.match(importedState.text, /<del class="idiff deletion">\s*删写\s*<\/del>/, path)
        assert.match(importedState.text, /^> 引用段落/m, path)
        // EPUB's HTML list serializer alternates bullets after a preceding
        // list. The marker and its text must remain inside the quote.
        assert.match(importedState.text, path === epub ? /^> \* 引用条目$/m : /^> - 引用条目$/m, path)
      }
      if (i > 0 && i < 8) assert.match(importedState.text, /源码末段乙/, path)
      assert.deepEqual(readFileSync(path), data)
    }
    const before = await state(page)
    // A real drop grants one import, not permission to reopen an unrelated
    // directory from a later IPC request. A corrupt package must also fail.
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::window::drop', [path]), imported[13])
    await waitForEvent(24, 'mt::show-notification')
    const damaged = join(root, '损坏.docx')
    writeFileSync(damaged, 'incomplete')
    await dropDocument(damaged)
    await waitForEvent(25, 'mt::show-notification')
    const after = await state(page)
    assert.equal(after.tabs.length, before.tabs.length)
    assert.equal(after.text, before.text)
    assert.equal(after.dirty, before.dirty)
    assert.equal(readFileSync(damaged, 'utf8'), 'incomplete')
    assert.equal(readFileSync(source, 'utf8'), original)

    // Run the combined content through the active editor as well as the
    // conversion library. A round trip through the same reader alone could
    // otherwise mask changes made when synchronizing the two editors.
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAUCAYAAADskT9PAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAYSURBVEhL7cEBAQAAAIIg/69uSEABAPBuChQAATsQ0ogAAAAASUVORK5CYII='
    const rich = join(root, '图文资料.html')
    writeFileSync(rich, [
      '<h1>质量核对</h1><p>核对开始</p>',
      '<table data-anchor-x="column -8pt" data-anchor-y="paragraph 4pt" data-table-width="252pt" data-wrap="square" data-wrap-distance="5pt 9pt 7pt 8pt"><caption>分区汇总</caption><thead><tr><th>地区</th><th>城市</th><th>金额</th></tr></thead>',
      '<tbody><tr><td rowspan="2"><strong>华东</strong></td><td>杭州</td><td>20</td></tr>',
      '<tr><td colspan="2"><a href="https://example.org/a?x=1&amp;y=2">上海</a></td></tr></tbody></table>',
      '<figure><img src="' + image + '" alt="地图" width="96" style="float: left; margin-right: 12pt"><figcaption>图一 <strong>范围</strong></figcaption></figure>',
      '<p><img src="' + image + '" alt="轮廓图" width="82" height="66" data-anchor-x="page -11.9pt" data-anchor-y="paragraph 12.05pt" data-wrap="tight" data-relative-x="-2%" data-relative-width="page 10.2%" data-relative-height="margin 7.5%" data-unlock-aspect="true" data-wrap-side="largest" data-wrap-distance="4pt 13pt 8pt 7pt" data-wrap-polygon="1252,0 0,12706 20035,20647 1252,0" data-layer="256" data-rotation="24.5"> 定位示意</p>',
      '<p>保留<span style="font-family: SimSun; font-size: 15.5pt; color: #AA4422;"><strong>复核样式</strong></span>。</p>',
      '<p><span class="text-box" data-anchor-x="page 100pt" data-anchor-y="page 58pt" data-wrap="square" data-box-width="156pt" data-box-height="64pt" data-box-fill="#DDEBFF" data-box-border="1.5pt #346FA3"><strong>旁注标题</strong><br>框内内容</span>相邻正文。</p>',
      '<p>组合开始<span class="drawing-group" data-anchor-x="page 100pt" data-anchor-y="page 140pt" data-wrap="square" data-rotation="18" data-group-width="294.4pt" data-group-height="82.8pt" data-group-alt="组图">' +
        '<img src="' + image + '" alt="成员图片" style="width: 121.13333px;height: 110.4px;" data-anchor-x="page 104.98126pt" data-anchor-y="page 108.549764pt" data-wrap="none" data-rotation="18">' +
        '<span class="text-box" data-anchor-x="page 210.764252pt" data-anchor-y="page 166.743307pt" data-wrap="none" data-rotation="18" data-box-width="179.4pt" data-box-height="73.6pt"><strong>说明标题</strong><br>组内标注</span></span>组合结束</p>',
      '<dl><dt>术语</dt><dd>第一</dd><dd>第二</dd></dl>',
      '<div class="page-break" data-page-section="nextPage" data-page-size="842pt 595pt" data-page-margins="36pt 48pt 54pt 60pt" data-page-header="图表 &amp; 明细" data-page-footer="第 {{page}} 页" data-page-number-start="1" data-page-columns="2" data-page-column-gap="24pt"></div>',
      '<h2>附录</h2><p>条件 <span class="math inline">\\(P\\left(A\\middle|B\\right)\\)</span></p>',
      '<p>面积 <span class="math inline">\\(\\frac{a}{b}\\)</span></p><p>核对完毕</p>'
    ].join(''))
    const checkRich = (text: string) => {
      assert.match(text, /# 质量核对/)
      assert.match(text, /<caption>分区汇总<\/caption>/)
      assert.match(text, /<table [^>]*data-anchor-x="column -8pt"[^>]*data-anchor-y="paragraph 4pt"[^>]*data-table-width="252pt"/)
      assert(text.includes('data-wrap-distance="5pt 9pt 7pt 8pt"'))
      assert.match(text, /class="text-box"[^>]*data-box-width="156pt"[^>]*data-box-fill="#DDEBFF"[^>]*data-box-border="1.5pt #346FA3"/)
      assert.equal(text.match(/\*\*旁注标题\*\*/g)?.length, 1)
      assert.equal(text.match(/class="drawing-group"/g)?.length, 1)
      assert.match(text, /组合开始<span class="drawing-group"[^>]*data-rotation="18"[^>]*data-group-width="294.4pt"[^>]*data-group-height="82.8pt"[^>]*data-group-alt="组图"/)
      assert.equal(text.match(/alt="成员图片"/g)?.length, 1)
      assert.match(text, /data-box-width="179\.4pt"[^>]*data-box-height="73\.6pt"[^>]*>\*\*说明标题\*\*(?:<br\s*\/?>| {2}\r?\n)组内标注<\/span><\/span>组合结束/)
      assert.match(text, /框内内容<\/span>\s*相邻正文。/)
      assert.match(text, /<td rowspan="2"><strong>华东<\/strong>/)
      assert.match(text, /<td colspan="2"><a href="https:\/\/example\.org\/a\?x=1&amp;y=2">上海<\/a>/)
      assert(text.includes(image), 'PNG data changed')
      assert.match(text, /<figure><img [^>]*alt="地图"[^>]*width="96"/)
      assert.match(text, /<figure><img [^>]*float: left;margin-right: 12pt;/)
      assert.match(text, /<figcaption>图一 <strong>范围<\/strong><\/figcaption>/)
      for (const attr of [
        'data-anchor-x="page -11.9pt"', 'data-anchor-y="paragraph 12.05pt"', 'data-wrap="tight"',
        'data-relative-x="-2%"', 'data-relative-width="page 10.2%"', 'data-relative-height="margin 7.5%"', 'data-unlock-aspect="true"',
        'data-wrap-side="largest"', 'data-wrap-distance="4pt 13pt 8pt 7pt"', 'data-layer="256"',
        'data-wrap-polygon="1252,0 0,12706 20035,20647 1252,0"', 'data-rotation="24.5"'
      ]) assert(text.includes(attr), 'Missing image setting ' + attr)
      assert.match(text, /<span style="[^"]*SimSun[^"]*15\.5pt;[^"]*#AA4422;[^>]*>\*\*复核样式\*\*<\/span>/)
      assert.match(text, /<dt>术语<\/dt><dd>第一<\/dd><dd>第二<\/dd>/)
      assert.equal(text.match(/data-page-section="nextPage"/g)?.length, 1)
      for (const attr of [
        'data-page-size="842pt 595pt"', 'data-page-columns="2"', 'data-page-column-gap="24pt"',
        'data-page-header="图表 &amp; 明细"', 'data-page-footer="第 {{page}} 页"', 'data-page-number-start="1"'
      ]) assert(text.includes(attr), 'Missing section setting ' + attr)
      assert.match(text, /## 附录/)
      assert(text.includes('条件 $P\\left(A\\middle|B\\right)$'))
      assert.match(text, /面积 \$\\frac\{a\}\{b\}\$/)
      assert.match(text, /核对完毕/)
    }
    const importRich = async(path: string) => {
      const bytes = readFileSync(path)
      const index = events.length
      const tabs = (await state(page)).tabs.length
      await dropDocument(path)
      await waitForEvent(index, 'mt::new-untitled-tab')
      const current = await until(page, 'rich import ' + path, s => s.tabs.length === tabs + 1)
      assert(current.dirty && !current.name)
      checkRich(current.text)
      assert.deepEqual(readFileSync(path), bytes)
    }
    await importRich(rich)
    if (await page.locator('.source-code').isVisible()) await page.keyboard.press('Control+e')
    const end = page.locator('.mu-editor .mu-paragraph-content').filter({ hasText: '核对完毕' })
    await end.waitFor({ timeout: 5000 })
    await end.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' 内容已核实')
    const destinations = [
      ['Word (.docx)', 'docx'], ['OpenDocument (.odt)', 'odt'], ['EPUB (.epub)', 'epub']
    ].map(([label, ext]) => ({ label, path: join(profile, '图文资料.' + ext) }))
    const richDialogs = await sessionDialogs(app, { saves: destinations.map(item => item.path) })
    for (const [i, item] of destinations.entries()) {
      if (i === 1) {
        await page.keyboard.press('Control+e')
        await focusSourceEnd()
        checkRich((await state(page)).text)
      }
      const index = events.length
      await choose(item.label)
      await waitForEvent(index, 'mt::export-success')
    }
    assert.equal(await richDialogs.saveCount(), destinations.length)
    for (const item of destinations) {
      await importRich(item.path)
      assert.match((await state(page)).text, /核对完毕 内容已核实/)
    }
    assert.equal(readFileSync(source, 'utf8'), original)
    assert.equal(await page.evaluate(() => window.__mdreSpec.errors.length), 0)
    assert.deepEqual(windowsSession(app)?.unhandled, [])
    console.log('PASS 9 native exports, 14 imports, both editors, cancel, image, drop, damaged files and rich document round trips', root)
  } finally {
    await app.close()
  }
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
