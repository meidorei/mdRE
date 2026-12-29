// Drive real Chromium composition/input/selection. No system clipboard or IME changes.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { CDPSession, Page } from 'playwright'
import type CodeMirror from 'codemirror'
import { emulatedRatio, launchWindows, markWindowsProfile } from './webview'
import { isolatePasteFiles, openBenchmarkFile, settle, state, until } from './editor'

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

// Distinct source documents can have the same empty paragraph in Muya.
// Force a real write by saving an edit before undoing to the imported text.
const undoToOriginal = async(page: Page, root: string, alternate: string): Promise<void> => {
  const source = page.locator('.source-code .CodeMirror')
  const cases = ['', '\ufeff', '\n', '\r\n', '\n\n\n', ' \n\n \n', '\n正文\n\n\n', '正文', '正文\r\n']
  for (const [index, bytes] of cases.entries()) {
    const file = join(root, '原文-' + index + '.md')
    const original = bytes.replace(/^\ufeff/, '').replaceAll('\r\n', '\n')
    const clean = () => until(page, 'original text ' + index, s => s.name === file && !s.dirty && s.text === original)
    writeFileSync(file, bytes, { flag: 'wx' })
    await openBenchmarkFile(page, file)
    await clean()
    const first = page.locator('.mu-editor .mu-paragraph-content').first()
    await first.click()
    await page.keyboard.press('x')
    const edited = await until(page, 'type before undo ' + index, s => s.dirty && !!s.text?.includes('x'))
    if (index === 3 || index === 6) {
      await openBenchmarkFile(page, alternate)
      await until(page, 'leave edited tab', s => s.name === alternate)
      await openBenchmarkFile(page, file)
      await until(page, 'return to edited tab', s => s.name === file && s.dirty && s.text === edited.text)
      await first.click()
    }
    await page.keyboard.press('Control+z')
    await clean()
    assert.equal(readFileSync(file, 'utf8'), bytes)
    await page.keyboard.press('Control+y')
    await until(page, 'redo edit ' + index, s => s.dirty && s.text === edited.text)
    await page.keyboard.press('Control+s')
    await until(page, 'save edit ' + index, s => !s.dirty && s.text === edited.text)
    assert(readFileSync(file, 'utf8').includes('x'))
    await page.keyboard.press('Control+z')
    await until(page, 'restore earlier bytes ' + index, s => s.dirty && s.text === original)
    await page.keyboard.press('Control+s')
    await clean()
    assert.equal(readFileSync(file, 'utf8'), bytes)
    await page.keyboard.press('Control+e')
    await source.waitFor()
    const literal = await source.evaluate((el: HTMLElement & { CodeMirror: CodeMirror.Editor }) => el.CodeMirror.getValue())
    assert.equal(literal, original)
    await page.keyboard.press('Control+e')
    await source.waitFor({ state: 'detached' })
    await clean()
    await page.keyboard.press('Control+w')
    await until(page, 'close original ' + index, s => !s.tabs.includes(file))
  }
}

// Removing the only newline changes the literal document without changing
// its block tree. Source undo and the WYSIWYG handoff both need to see it.
const editOnlyNewline = async(page: Page, root: string): Promise<void> => {
  const file = join(root, '仅换行.md')
  writeFileSync(file, '\r\n', { flag: 'wx' })
  await openBenchmarkFile(page, file)
  const clean = () => until(page, 'original CRLF', s => s.name === file && !s.dirty && s.text === '\n')
  const empty = () => until(page, 'explicitly deleted CRLF', s => s.name === file && s.dirty && s.text === '')
  await clean()
  const source = page.locator('.source-code .CodeMirror')
  await page.keyboard.press('Control+e')
  await source.waitFor()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Backspace')
  await empty()
  await page.keyboard.press('Control+z')
  await clean()
  await page.keyboard.press('Control+y')
  await empty()
  await page.keyboard.press('Control+e')
  await source.waitFor({ state: 'detached' })
  await empty()
  await page.locator('.mu-editor .mu-paragraph-content').first().click()
  await page.keyboard.press('Control+z')
  await clean()
  await page.keyboard.press('Control+y')
  await empty()
  await page.keyboard.press('Control+z')
  await clean()
  assert.equal(readFileSync(file, 'utf8'), '\r\n')
}

const undoExternalSpelling = async(page: Page, root: string): Promise<void> => {
  const pairs = [['Body', 'Body\n'], ['Body\n', 'Body'], ['\n\n', ''], [' \n', '\n\n'], ['Body', 'Changed\n']]
  for (const [index, [before, after]] of pairs.entries()) {
    const file = join(root, '外部换行-' + index + '.md')
    writeFileSync(file, before, { flag: 'wx' })
    await openBenchmarkFile(page, file)
    await until(page, 'open before external change ' + index, s => s.name === file && !s.dirty && s.text === before)
    await settle(page)
    writeFileSync(file, after)
    const reloaded = () => until(page, 'reloaded spelling ' + index, s => s.name === file && !s.dirty && s.text === after)
    await reloaded()
    await page.locator('.mu-editor .mu-paragraph-content').first().click()
    await page.keyboard.press('Control+z')
    const undone = () => until(page, 'before reload ' + index, s => s.name === file && s.dirty && s.text === before)
    await undone()
    const source = page.locator('.source-code .CodeMirror')
    await page.keyboard.press('Control+e')
    await source.waitFor()
    assert.equal(await source.evaluate((el: HTMLElement & { CodeMirror: CodeMirror.Editor }) => el.CodeMirror.getValue()), before)
    await page.keyboard.press('Control+e')
    await source.waitFor({ state: 'detached' })
    await undone()
    await page.keyboard.press('Control+y')
    await reloaded()
    assert.equal(readFileSync(file, 'utf8'), after)
    await page.keyboard.press('Control+w')
    await until(page, 'close externally changed file ' + index, s => !s.tabs.includes(file))
  }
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
    await isolatePasteFiles(page)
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
    await undoToOriginal(page, root, file)
    await editOnlyNewline(page, root)
    await undoExternalSpelling(page, root)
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
