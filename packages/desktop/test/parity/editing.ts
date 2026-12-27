// Drive real Chromium composition/input/selection. No system clipboard or IME changes.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { CDPSession, Page } from 'playwright'
import type CodeMirror from 'codemirror'
import { emulatedRatio, launchWindows, markWindowsProfile } from './webview'
import { openBenchmarkFile, settle, state, until } from './editor'

// A remote connection can resize the desktop and change the pixel ratio
// independently. Change only the test page, leaving Windows settings alone.
const resizeWhileEditing = async(page: Page, cdp: CDPSession, file: string): Promise<void> => {
  const native = await page.evaluate(() => devicePixelRatio)
  const original = '# 窗口\n\n段落 📝\n\n' + '改变视口宽度时重新折行。'.repeat(24) + '\n'
  const richText = original.replace('段落 📝', '段落 📝 保留选择')
  const both = richText.replace('# 窗口', '# 窗口 源码修改')
  writeFileSync(file, original)
  await openBenchmarkFile(page, file)
  await until(page, 'open scale sample', s => s.name === file && !s.dirty && s.text === original)

  const source = page.locator('.source-code .CodeMirror')
  const checkSelection = async(mode: 'wysiwyg' | 'source'): Promise<void> => {
    for (let n = 0; n < 4; n++) await page.keyboard.press('Shift+ArrowLeft')
    for (const [width, height, scale] of [[1120, 790, 1], [824, 586, 1.5], [1120, 790, 1.5], [824, 586, 1]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
      await settle(page)
      const screen = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, document.hasFocus()])
      assert.deepEqual(screen, [width, height, emulatedRatio(native, scale), true])
      const current = await state(page)
      assert.equal(current.name, file)
      assert.equal(current.dirty, true)
      if (mode === 'wysiwyg') {
        assert.equal(await page.evaluate(() => document.getSelection()?.toString()), '保留选择')
        assert.equal(current.text, richText)
      } else {
        const sample = await source.evaluate((el: HTMLElement & { CodeMirror: CodeMirror.Editor }) =>
          [el.CodeMirror.getSelection(), el.CodeMirror.getValue()])
        assert.deepEqual(sample, ['源码修改', both])
      }
      assert.equal(readFileSync(file, 'utf8'), original)
    }
    await cdp.send('Emulation.clearDeviceMetricsOverride')
    await settle(page)
    assert.equal(await page.evaluate(() => devicePixelRatio), native)
  }

  await page.locator('.mu-editor .mu-paragraph-content').filter({ hasText: '段落 📝' }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 保留选择')
  await until(page, 'unsaved paragraph before resizing', s => s.dirty && s.text === richText)
  await checkSelection('wysiwyg')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Control+z')
  await until(page, 'undo after resizing', s => s.text === original)
  await page.keyboard.press('Control+y')
  await until(page, 'redo after resizing', s => s.dirty && s.text === richText)

  await page.keyboard.press('Control+e')
  await source.locator('.CodeMirror-lines').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 源码修改')
  await checkSelection('source')
  await page.keyboard.press('Control+e')
  await source.waitFor({ state: 'detached' })
  await until(page, 'both edits after resizing', s => s.dirty && s.text === both)
  await page.keyboard.press('Control+s')
  await until(page, 'save after resizing', s => !s.dirty && s.text === both)
  assert.equal(readFileSync(file, 'utf8'), both)
  await page.keyboard.press('Control+w')
  await until(page, 'close scale sample', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen scale sample', s => s.name === file && !s.dirty && s.text === both)
}

const main = async() => {
  const [output, exe] = process.argv.slice(2)
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(output) && (isAbsolute(local) || local.startsWith('..')) && isAbsolute(exe))
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'composition-'))
  const profile = join(root, 'profile')
  mkdirSync(profile)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    autoSave: false, openFilesInNewWindow: false, startUpAction: 'restoreAll'
  }))
  const file = join(root, '输入.md')
  const initial = 'First\n\nSecond\n\nThird\n'
  writeFileSync(file, initial)
  const host = await launchWindows(exe, profile, [file])
  const { page } = host
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', entry => {
    if (entry.type() === 'error') errors.push(entry.text())
  })
  try {
    page.setDefaultTimeout(12000)
    const cdp = await page.context().newCDPSession(page)
    const compose = async(text: string) => {
      await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    }
    const commit = async(text: string) => { await cdp.send('Input.insertText', { text }) }
    const first = page.locator('.mu-editor .mu-paragraph-content').first()
    await first.waitFor()
    await first.click()
    await page.keyboard.press('End')
    await compose('nihao')
    assert.equal(await first.textContent(), 'Firstnihao')
    await compose('')
    assert.equal(await first.textContent(), 'First')
    assert.equal((await state(page)).text, initial)
    assert.equal((await state(page)).dirty, false)
    console.log('PASS cancelled composition leaves original content clean')

    const withIme = initial.replace('First', 'First你好')
    await compose('ni')
    await compose('nihao')
    await commit('你好')
    await page.keyboard.press('Control+s')
    await until(page, 'composition followed by immediate save', s => !s.dirty && s.text === withIme)
    assert.equal(readFileSync(file, 'utf8'), withIme)

    // Delete across two actual paragraphs, then verify the whole undo/redo chain.
    await page.evaluate(() => {
      const blocks = document.querySelectorAll('.mu-editor .mu-paragraph-content .mu-plain-text')
      const start = blocks[0].firstChild
      const end = blocks[1].firstChild
      if (!start || !end) throw new Error('Missing paragraph text')
      document.getSelection()?.setBaseAndExtent(start, 2, end, 3)
      document.dispatchEvent(new Event('selectionchange'))
    })
    assert((await page.evaluate(() => document.getSelection()?.toString()))?.includes('rst你好'))
    await page.keyboard.press('Delete')
    const joined = 'Fiond\n\nThird\n'
    await until(page, 'selection across paragraphs', s => s.dirty && s.text === joined)
    await page.keyboard.press('Control+z')
    await until(page, 'undo restores both paragraphs', s => s.text === withIme)
    await page.keyboard.press('Control+y')
    await until(page, 'redo merges the paragraphs', s => s.text === joined)
    await page.keyboard.press('Control+z')
    await until(page, 'second undo', s => s.text === withIme)

    await first.click()
    await page.keyboard.press('End')
    await first.evaluate(target => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/html', '<b>重要</b>')
      clipboardData.setData('text/plain', '重要')
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    })
    await until(page, 'formatted HTML paste', s => s.text.includes('**重要**'))
    await page.keyboard.press('Control+e')
    await page.locator('.CodeMirror').first().waitFor()
    await page.locator('.CodeMirror-lines').first().click()
    await page.keyboard.press('Control+End')
    await compose('zhong')
    await commit('终')
    await page.keyboard.press('Control+e')
    await first.waitFor()
    await until(page, 'last committed character survives immediate source handoff', s =>
      s.text.includes('**重要**') && s.text.trimEnd().endsWith('终'))
    await page.keyboard.press('Control+s')
    const saved = await until(page, 'saved after handoff', s => !s.dirty && s.text.includes('终'))
    assert.equal(readFileSync(file, 'utf8'), saved.text)

    writeFileSync(file, 'external\n')
    await until(page, 'clean document reloads after an external write', s => !s.dirty && s.text === 'external\n')
    await page.keyboard.press('Control+z')
    await until(page, 'undo a real external reload', s => s.dirty && s.text === saved.text)
    await page.keyboard.press('Control+y')
    await until(page, 'redo a real external reload', s => s.text === 'external\n')
    await delay(850)
    assert.equal(readFileSync(file, 'utf8'), 'external\n')
    // Exercise WebView2's actual Backspace handling without taking over
    // the system clipboard. The second sample is one grapheme, five code points.
    for (const suffix of ['🙂', '👨‍👩‍👧']) {
      await first.click()
      await page.keyboard.press('End')
      await first.evaluate((target, text) => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', text)
        target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
      }, suffix)
      await until(page, 'paste ' + suffix, s => s.text === 'external' + suffix + '\n')
      await page.keyboard.press('Backspace')
      await until(page, 'remove ' + suffix + ' in one keystroke', s => s.text === 'external\n')
      assert.equal(await first.innerText(), 'external')
    }
    await resizeWhileEditing(page, cdp, join(root, '缩放.md'))
    assert.deepEqual(errors, [])
    await cdp.detach()
  } finally {
    await host.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
