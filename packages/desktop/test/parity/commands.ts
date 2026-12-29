// Use actual Windows menus and file pickers. All automation is bound to the
// child PID, and all saves go to new filenames under this run's test folder.
import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { launchWindows, markWindowsProfile } from './webview'
import { until as waitForEditor } from './editor'

const until = async(check: () => boolean, label: string): Promise<void> => {
  const end = Date.now() + 20000
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out waiting for ' + label)
    await delay(80)
  }
}

const main = async(): Promise<void> => {
  const [output, exe] = process.argv.slice(2)
  assert(output && isAbsolute(output) && exe && isAbsolute(exe))
  assert(relative(resolve('../..'), output).startsWith('..') || isAbsolute(relative(resolve('../..'), output)))
  mkdirSync(output, { recursive: true })
  const dir = mkdtempSync(join(output, 'commands-'))
  const profile = join(dir, 'profile')
  const note = join(dir, '测试标题.md')
  const review = '审阅<span class="deletion" author="Editor">旧稿</span><span class="insertion" author="Editor">定稿</span>' +
    '<span class="comment-start" id="4" author="Editor">请核对</span>范围<span class="comment-end" id="4"></span>。\n\n' +
    '讨论<span class="comment-start" id="8" author="A" data-resolved="true">确认版本</span>' +
    '<span class="comment-start" id="11" author="B" data-reply-to="8" data-resolved="true">已确认</span>' +
    '结果<span class="comment-end" id="8"></span><span class="comment-end" id="11"></span>。\n\n' +
    '双审<span class="insertion" author="A">保留<span class="deletion" author="B">撤销片段</span>新文</span>' +
    '<span class="deletion" author="A">旧文<span class="insertion" author="B">内层增写</span></span>。\n\n' +
    '调色<span class="format-change" author="B" data-before="" data-before-style="font-family: Arial;color: #113366;">' +
    '<span style="font-family: SimSun;font-size: 15.5pt;color: #AA4422;">混排</span></span>。\n\n' +
    '复核<span class="format-change" author="A" data-before="italic">**重点**</span>。\n\n' +
    '<p style="text-align: center;">汇总<span class="paragraph-format-change" author="B" data-before="text-align: right;"></span></p>'
  const original = '# Test heading\n\nParagraph with **strong** text.\n\n## Section\n\nLine two.\n\n![example](./插图-测试.png)\n\n' + review + '\n'
  const file = (name: string) => join(dir, name)
  mkdirSync(profile)
  writeFileSync(file('.mdre-test'), '')
  copyFileSync(resolve('static/logo-96px.png'), file('插图-测试.png'))
  writeFileSync(note, original)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: 'zh-CN', autoSave: false, showPandocConvert: true, openFilesInNewWindow: false
  }))
  console.log('Test fixture', dir)
  const host = await launchWindows(exe, profile, ['--debug', note])
  const { child, page } = host
  const run = async(script: string, ...args: string[]) => {
    await promisify(execFile)('pwsh.exe', [
      '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/' + script + '.ps1'),
      String(child.pid), ...args
    ], { timeout: 26000, windowsHide: true })
  }
  const menu = async(...items: string[]) => {
    // Closing a native picker can leave focus in its owner for a frame.
    await page.bringToFront()
    await page.waitForFunction(() => document.hasFocus() && !document.querySelector('.print-container'))
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await page.locator('.frameless-titlebar-menu').click()
    await run('menu', items.join('|'))
  }
  const save = async(name: string, cancel = false) => {
    await run('dialog', dir, name, ...(cancel ? ['-Cancel'] : []))
    if (!cancel) await until(() => existsSync(file(name)), name)
  }
  const errors: string[] = []
  const imageRequests: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.hostname === 'mdre.localhost' && url.pathname === '/image') {
      imageRequests.push(url.searchParams.get('src') || '')
    }
  })
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 150))
    if (message.type() === 'warning' && message.text().includes("Couldn't find callback id")) {
      errors.push(message.text())
    }
  })
  try {
    await page.locator('.mu-paragraph-content').first().waitFor()
    const recent = await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::get-recently-used-documents'))
    assert.equal(recent[0].pathname, note)
    const confirm = page.locator('.print-settings-dialog .button-primary')
    await menu('文件', '导出', '导出为 HTML')
    await confirm.click()
    await save('样式.html')
    const html = readFileSync(file('样式.html'), 'utf8')
    assert(html.includes('Test heading') && html.includes('strong') && html.includes('<style'))
    assert(!html.includes('http://mdre.localhost/'))
    const src = html.match(/<img\b[^>]*\bsrc="([^"]+)"/i)?.[1]
    assert(src?.startsWith('file://') && decodeURIComponent(src).endsWith('/插图-测试.png'))
    console.log('PASS HTML via File menu')

    await page.keyboard.press('Control+Alt+e')
    await confirm.click()
    await save('canceled.pdf', true)
    await page.waitForFunction(() => !document.querySelector('.print-container'))
    assert(!existsSync(file('canceled.pdf')))
    await page.keyboard.press('Control+Alt+e')
    await confirm.click()
    await save('print.pdf')
    const pdf = readFileSync(file('print.pdf'))
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
    assert(pdf.includes('/StructTreeRoot') && pdf.includes('/Outlines'))
    assert(pdf.includes('/Subtype /Image'))
    await page.waitForFunction(() => !document.querySelector('.print-container'))
    assert.equal(readFileSync(note, 'utf8'), original)
    console.log('PASS PDF with bookmarks, tags, cancellation and cleanup')

    const tool = await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::pandoc::command'))
    assert.equal(tool.command, null)
    assert.equal(tool.native, true)
    const labels = JSON.parse(readFileSync(resolve('static/locales/zh-CN.json'), 'utf8'))
    const conversion = JSON.parse(readFileSync(resolve('src-tauri/conversion-locales.json'), 'utf8'))
    await menu('文件', conversion['zh-CN'].title, 'Word (.docx)')
    await save('转换.docx')
    assert.equal(readFileSync(file('转换.docx')).subarray(0, 2).toString(), 'PK')
    const wordBytes = readFileSync(file('转换.docx'))
    await menu('文件', labels.menu.file.import)
    await run('dialog', dir, '转换.docx', '-Open')
    await page.waitForFunction(() => document.querySelector('.filename')?.textContent?.includes('Untitled'))
    await page.waitForFunction(() => document.querySelector('.mu-container')?.textContent?.includes('Test heading'))
    await page.keyboard.press('Control+s')
    await save('重新导入.md')
    const imported = readFileSync(file('重新导入.md'), 'utf8')
    assert(imported.includes('Test heading'))
    assert(imported.includes('审阅定稿范围。') && !/旧稿|请核对|comment-start/.test(imported))
    assert(imported.includes('讨论结果。') && !/确认版本|已确认|data-reply-to/.test(imported))
    assert(imported.includes('双审保留新文。') && !/撤销片段|旧文|内层增写|Arial|113366/.test(imported))
    assert.match(imported, /调色<span style="[^"]*SimSun[^"]*15\.5pt;[^"]*#AA4422;">混排<\/span>/)
    assert(imported.includes('复核**重点**。') && !/format-change|data-before/.test(imported))
    assert(imported.includes('<p style="text-align: center;">汇总</p>'))
    // The untitled document has no base path. Its embedded picture must
    // be readable independently of the original Word and Markdown files.
    const picture = imported.match(/!\[example\]\(data:image\/png;base64,([A-Za-z0-9+/=]+)\)/)
    assert(picture, 'No inline Word image after saving imported Markdown')
    assert.deepEqual(Buffer.from(picture[1], 'base64'), readFileSync(file('插图-测试.png')))
    assert.deepEqual(readFileSync(file('转换.docx')), wordBytes)
    assert.equal(readFileSync(note, 'utf8'), original)
    assert(!imageRequests.some(url => /^file:\/\/media\//i.test(url)))
    await page.keyboard.press('Control+w')
    await page.waitForFunction(() => document.querySelector('.filename')?.textContent?.includes('测试标题.md'))
    console.log('PASS Word menu, import and save to Markdown')

    await menu('文件', conversion['zh-CN'].importReview)
    await run('dialog', dir, '转换.docx', '-Open')
    await page.waitForFunction(() => document.querySelector('.filename')?.textContent?.includes('Untitled'))
    await page.waitForFunction(() => document.querySelector('.mu-container')?.textContent?.includes('Test heading'))
    await page.keyboard.press('Control+s')
    await save('保留审阅.md')
    const tracked = readFileSync(file('保留审阅.md'), 'utf8')
    assert.match(tracked, /class="deletion" author="Editor">旧稿<\/span>/)
    assert.match(tracked, /class="insertion" author="Editor">定稿<\/span>/)
    assert.match(tracked, /class="comment-start" id="(\d+)" author="Editor">请核对<\/span>范围<span class="comment-end" id="\1"><\/span>/)
    assert.match(tracked, /id="(\d+)" author="A" data-resolved="true">确认版本<\/span><span class="comment-start" id="(\d+)" author="B" data-reply-to="\1" data-resolved="true">已确认<\/span>结果/)
    assert(tracked.includes('双审<span class="insertion" author="A">保留<span class="deletion" author="B">撤销片段</span>新文</span>'))
    assert(tracked.includes('<span class="deletion" author="A">旧文<span class="insertion" author="B">内层增写</span></span>'))
    assert.match(tracked, /调色<span class="format-change" author="B" data-before="" data-before-style="[^"]*Arial[^"]*#113366;"><span style="[^"]*SimSun[^"]*15\.5pt;[^"]*#AA4422;">混排<\/span><\/span>/)
    assert(tracked.includes('<span class="format-change" author="A" data-before="italic">**重点**</span>'))
    assert(tracked.includes('汇总<span class="paragraph-format-change" author="B" data-before="text-align: right;"></span>'))
    assert.deepEqual(readFileSync(file('转换.docx')), wordBytes)
    assert.equal(readFileSync(note, 'utf8'), original)
    await page.keyboard.press('Control+w')
    await page.waitForFunction(() => document.querySelector('.filename')?.textContent?.includes('测试标题.md'))
    console.log('PASS explicit review import with text, formatting, anchored comments and resolved replies')

    const script = file('test uploader.cmd')
    writeFileSync(script, '@echo off\r\nif not exist "%~1" exit /b 6\r\necho %~z1%~x1\r\n')
    const image = file('图 example.png')
    writeFileSync(image, Buffer.from([1, 2, 3]))
    await page.evaluate(cliScript => {
      window.electron.ipcRenderer.send('mt::set-user-data', { cliScript, currentUploader: 'cliScript' })
    }, script)
    await until(() => existsSync(join(profile, 'dataCenter.json')) &&
      JSON.parse(readFileSync(join(profile, 'dataCenter.json'), 'utf8')).cliScript === script, 'local uploader')
    const result = await page.evaluate(async({ note, image }) => Promise.all([
      window.uploader.uploadImage({ pathname: note, isPath: false, image: { name: '剪贴板.jpg', data: new Uint8Array([0, 2, 3, 255]) } }),
      window.uploader.uploadImage({ pathname: note, isPath: true, image }),
      window.uploader.uploadImage({ pathname: note, isPath: true, image: note })
    ]), { note, image })
    assert.deepEqual(result, ['4.jpg', '3.png', note])
    assert(!readdirSync(profile).some(item => item.startsWith('marktext-upload-')))
    console.log('PASS path and binary upload to offline fixture CLI')

    // Keep the list as the sole content so the first paragraph is a list
    // item. Read the on-disk source after each real menu action.
    const list = file('列表.md')
    const tight = '- one\n- two\n'
    const loose = '- one\n\n- two\n'
    writeFileSync(list, tight)
    const open = async(pathname: string) => page.evaluate(path =>
      window.electron.ipcRenderer.send('mt::open-file', path, {}), pathname)
    await open(list)
    const item = page.locator('.mu-bullet-list .mu-paragraph-content').first()
    for (const markdown of [loose, tight]) {
      await item.click()
      await page.keyboard.press('End')
      await menu(labels.menu.paragraph.title, labels.menu.paragraph.looseListItem)
      await waitForEditor(page, 'changed list spacing', s => s.dirty && s.text.replaceAll('\r\n', '\n') === markdown)
      await page.keyboard.press('Control+s')
      await until(() => readFileSync(list, 'utf8').replaceAll('\r\n', '\n') === markdown, 'list spacing')
    }
    console.log('PASS loose and tight list round trip through native menu')
    await page.keyboard.press('Control+w')
    await page.waitForFunction(() => document.querySelector('.filename')?.textContent?.includes('测试标题.md'))

    // Intercept the diagram image before opening the fixture, including
    // fallback URLs. Never contact a diagram service from this test.
    const requests: string[] = []
    const custom = 'http://localhost:9999/plantuml'
    await page.route(/\/plantuml\/svg\//, async route => {
      requests.push(route.request().url())
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"><text x="0" y="15">A to B</text></svg>'
      })
    })
    const diagram = file('示意图.md')
    writeFileSync(diagram, '# Diagram\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n')
    await open(diagram)
    for (const server of ['https://www.plantuml.com/plantuml', custom]) {
      if (server === custom) {
        await page.evaluate(url => window.electron.ipcRenderer.send('mt::set-user-preference', { plantumlServer: url }), server)
        await page.locator('.mu-container h1').first().click()
      }
      const img = page.locator('img[src^="' + server + '/svg/"]').first()
      await img.waitFor()
      await page.waitForFunction(prefix =>
        Array.from(document.images).some(node => node.src.startsWith(prefix + '/svg/') && node.naturalWidth === 80), server)
      const src = await img.getAttribute('src')
      assert(src && requests.includes(src))
      assert.match(src.slice((server + '/svg/').length), /^[A-Za-z0-9_-]+$/)
    }
    console.log('PASS default and custom PlantUML image source with intercepted requests')
    await page.keyboard.press('Control+w')
    await page.waitForFunction(() => document.querySelector('.filename')?.textContent?.includes('测试标题.md'))

    await page.keyboard.press('Control+e')
    await page.locator('.CodeMirror').first().waitFor()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('pending-draft')
    const reload = page.waitForEvent('domcontentloaded')
    await page.keyboard.press('Control+F5')
    await reload
    await page.waitForFunction(() => document.body.innerText.includes('pending-draft'))
    assert.equal(readFileSync(note, 'utf8'), original)
    await page.keyboard.press('Control+s')
    await until(() => readFileSync(note, 'utf8').includes('pending-draft'), 'saving after reload')
    console.log('PASS debug reload preserves dirty model and does not silently save')
    assert.deepEqual(errors, [])
  } finally {
    await host.close()
  }
  assert.equal(child.exitCode, 0)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
