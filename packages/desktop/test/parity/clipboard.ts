// Exercise both sides of Muya's DataTransfer pipeline without reading or
// replacing the desktop clipboard. Only the system clipboard calls are doubles.
// tsx test/parity/clipboard.ts <outside repo> <extracted mdre.exe>
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { Page } from 'playwright'
import type { Muya } from '@muyajs/core'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { launchWindows, markWindowsProfile } from './webview'
import { until } from './editor'

interface ClipboardSample {
  marker?: string
  text?: string
  html?: string
  ticket?: number
  png?: number[]
  cancelled?: number
  writes: string[]
  block?: { text: string; html?: string }
  refuse: boolean
}
type EditorWindow = Window & { sample: ClipboardSample }

// The block menu writes through the browser Clipboard API, while the image
// viewer writes through the desktop bridge. Keep both boundaries in memory.
const checkBlockCopy = async(page: Page, dir: string): Promise<void> => {
  const note = join(dir, 'blocks.md')
  writeFileSync(note, 'Some **bold** text\n\n```js\nconst a = 1;\n```\n')
  await page.evaluate(() => {
    const state = (window as unknown as EditorWindow).sample
    const isolated = {
      async writeText(text: string) { state.block = { text } },
      async write(items: ClipboardItem[]) {
        if (items.length !== 1) throw new Error('Expected one clipboard item')
        const text = await (await items[0].getType('text/plain')).text()
        const html = await (await items[0].getType('text/html')).text()
        state.block = { text, html }
      }
    }
    Object.defineProperty(navigator, 'clipboard', { value: isolated })
    if (Reflect.get(navigator, 'clipboard') !== isolated) throw new Error('Cannot isolate the block copy action')
  })
  await page.evaluate(path => window.electron.ipcRenderer.send('mt::window::drop', [path]), note)
  await until(page, 'block menu fixture opens', s => s.name === note && s.text.includes('**bold**'))
  const copyBlock = async(target: string, format: string) => {
    await page.evaluate(() => { delete (window as unknown as EditorWindow).sample.block })
    await page.locator('.editor-component ' + target).first().hover()
    // The editor throttles pointer tracking. Wait until the handle belongs
    // to this block, even if the preceding menu can still be clicked.
    await page.waitForFunction(selector => {
      const block = document.querySelector('.editor-component ' + selector)?.closest('.mu-container > *')
      const button = document.querySelector('.mu-front-button-wrapper')
      if (!block || !button || getComputedStyle(button).opacity !== '1') return false
      return Math.abs(button.getBoundingClientRect().top - block.getBoundingClientRect().top) < 2
    }, target)
    await page.locator('.mu-front-button').click()
    const menu = page.locator('.mu-front-menu')
    await menu.locator('li.copy-as').hover()
    await menu.locator('li.copy-as-' + format).click()
    await page.waitForFunction(() => !!(window as unknown as EditorWindow).sample.block)
    await page.waitForFunction(() => {
      const layer = document.querySelector('.mu-front-menu')?.parentElement
      return !!layer && getComputedStyle(layer).opacity === '0'
    })
    const block = await page.evaluate(() => (window as unknown as EditorWindow).sample.block)
    assert(block)
    return block
  }
  assert.equal((await copyBlock('pre', 'markdown')).text, '```js\nconst a = 1;\n```\n')
  assert.match((await copyBlock('.mu-paragraph-content', 'html')).text, /<strong>bold<\/strong>/)
  const rich = await copyBlock('.mu-paragraph-content', 'rich')
  assert.match(rich.html ?? '', /<strong>bold<\/strong>/)
  assert.equal(rich.text, 'Some **bold** text\n')
  console.log('PASS whole block menu copies Markdown, HTML and Rich Text into isolated clipboard items')
}

const checkImagePreview = async(page: Page, dir: string, image: string): Promise<void> => {
  const png = readFileSync(image)
  const server = createServer((request, response) => {
    if (request.url === '/redirect.svg') {
      response.writeHead(302, { Location: '/image.svg' })
      response.end()
    } else if (request.url === '/image.svg') {
      response.setHeader('Content-Type', 'image/svg+xml')
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="60" height="40" fill="red"/></svg>')
    } else if (request.url === '/generic.png' || request.url === '/untyped.png') {
      if (request.url === '/generic.png') response.setHeader('Content-Type', 'application/octet-stream')
      response.end(png)
    } else {
      response.writeHead(404)
      response.end()
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    const address = server.address()
    assert(address && typeof address === 'object')
    for (const name of ['local', 'mixed', 'generic.png', 'untyped.png', 'redirect.svg']) {
      const note = join(dir, name + '.md')
      const local = name === 'local' || name === 'mixed'
      const src = local ? 'source/assets/source.png' : 'http://127.0.0.1:' + address.port + '/' + name
      writeFileSync(note, '<img src="' + src + '" alt="preview" width="48" height="48">\n\ntarget\n')
      await page.evaluate(path => window.electron.ipcRenderer.send('mt::window::drop', [path]), note)
      await until(page, 'open preview ' + name, s => s.name === note && s.text.includes(src))
      await page.evaluate(() => {
        const sample = (window as unknown as EditorWindow).sample
        delete sample.png
        delete sample.cancelled
        delete sample.ticket
      })
      await page.locator('.editor-component .mu-image-success img').first().click()
      await page.keyboard.press('Space')
      await page.getByRole('button', { name: 'Copy image', exact: true }).click()
      await page.locator('.media-viewer-toolbar button.is-done').waitFor()
      await page.waitForFunction(() => (window as unknown as EditorWindow).sample.cancelled === 42)
      const result = await page.evaluate(async() => {
        const sample = (window as unknown as EditorWindow).sample
        if (!sample.png || sample.text || sample.html || sample.ticket !== 42) throw new Error('Unexpected image clipboard payload')
        const bitmap = await createImageBitmap(new Blob([new Uint8Array(sample.png)], { type: 'image/png' }))
        try {
          const { width, height } = bitmap
          const canvas = new OffscreenCanvas(width, height)
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          if (!ctx) throw new Error('Canvas missing')
          ctx.drawImage(bitmap, 0, 0)
          return { width, height, first: ctx.getImageData(0, 0, 1, 1).data[3], last: ctx.getImageData(width - 1, height - 1, 1, 1).data[3] }
        } finally {
          bitmap.close()
        }
      })
      if (name === 'redirect.svg') assert.deepEqual(result, { width: 120, height: 80, first: 255, last: 0 })
      else assert.deepEqual([result.width, result.height], [96, 96])
      await page.keyboard.press('Escape')
      await page.locator('.media-viewer-toolbar').waitFor({ state: 'hidden' })
      if (local) {
        const target = page.locator('.mu-paragraph-content').filter({ hasText: 'target' }).first()
        await target.click()
        await page.keyboard.press('End')
        await target.evaluate((node, mixed) => {
          const sample = (window as unknown as EditorWindow).sample
          if (!sample.png) throw new Error('Preview copy did not provide a PNG')
          const clipboardData = new DataTransfer()
          if (mixed) clipboardData.setData('text/plain', 'external label')
          clipboardData.items.add(new File([new Uint8Array(sample.png)], 'preview.png', { type: 'image/png' }))
          node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
        }, name === 'mixed')
        // A data URL with a temporary alt text is visible during the write.
        // Wait for the relative link and verify the file before requesting save.
        const copied = await page.evaluate(() => (window as unknown as EditorWindow).sample.png)
        assert(copied)
        const bytes = Buffer.from(copied)
        const file = join('assets', createHash('sha1').update(bytes).digest('hex') + '.png')
        const reference = 'target![](' + file.replaceAll('\\', '\\\\') + ')\n'
        const expected = readFileSync(note, 'utf8').replace('target\n', reference)
        const pasted = await until(page, 'preview PNG pasted as a separate image', s => s.dirty && s.text === expected)
        assert.deepEqual(readFileSync(join(dir, file)), bytes)
        await page.locator('.editor-component .mu-image-success img').nth(1).waitFor()
        await page.keyboard.press('Control+s')
        await until(page, 'separate image saved to disk', s => !s.dirty && s.text === pasted.text)
        assert.equal(readFileSync(note, 'utf8').replaceAll('\r\n', '\n'), pasted.text)
        assert.deepEqual(readFileSync(image), png)
      }
      console.log('PASS preview image copy', name, result)
    }
  } finally {
    await new Promise<void>(resolve => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }
}

// Include the full image token and both endpoints of a real editor
// selection. Never use keyboard copy/paste or the system clipboard here.
const checkImageSelections = async(page: Page, dir: string, raw: string) => {
  const assets = join(dir, 'source', 'assets')
  const fence = '```text\n'
  const old = '<img src="assets/source.png" alt="replace me" width="24">'
  const block = fence + 'alpha\n```\n'
  for (const kind of ['image', 'ordinary', 'plain', 'code', 'language'] as const) {
    const note = join(dir, 'source', kind + '.md')
    const cross = kind === 'code' || kind === 'language'
    const source = raw + '\n\n' + (kind === 'image' ? old + '\n' : block) + (cross ? '\nafter\n' : '')
    writeFileSync(note, source)
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::window::drop', [path]), note)
    await until(page, 'open ' + kind + ' paste target', s => s.name === note && s.text === source)
    const images = page.locator('.editor-component .mu-image-success img')
    await images.first().click()
    const payload = await page.evaluate(() => {
      const clipboardData = new DataTransfer()
      const event = new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true })
      document.dispatchEvent(event)
      if (!event.defaultPrevented) throw new Error('Missing image selection')
      return { text: clipboardData.getData('text/plain'), html: clipboardData.getData('text/html') }
    })
    assert.equal(payload.text, raw)
    assert.match(payload.html, /data-marktext-image/)
    let expected: string
    if (kind === 'image') {
      await images.nth(1).click()
      expected = raw + '\n\n' + raw + '\n'
    } else if (cross) {
      const selection = await page.evaluate(anchor => {
        type Content = HTMLElement & { __MUYA_BLOCK__: NonNullable<Muya['editor']['activeContentBlock']> }
        const start = document.querySelector<Content>(anchor === 'code' ? '.mu-codeblock-content' : '.mu-language-input')?.__MUYA_BLOCK__
        const end = [...document.querySelectorAll<Content>('.mu-paragraph-content')].find(el => el.textContent === 'after')?.__MUYA_BLOCK__
        if (!start?.parent || !end) throw new Error('Missing selection endpoints')
        const muya = start.muya
        muya.domNode.focus()
        const applied = muya.setSelection({
          kind: 'text',
          anchor: { path: anchor === 'language' ? [...start.parent.path, 'meta', 'lang'] : start.path, offset: 2 },
          focus: { path: end.path, offset: 2 }
        } as Parameters<Muya['setSelection']>[0])
        const state = muya.editor.selection.getTextSelection()
        return { applied, same: state?.isSelectionInSameBlock, start: state?.anchor.block.blockName, cursor: start.getCursor() }
      }, kind)
      assert.deepEqual(selection, { applied: true, same: false, start: kind === 'code' ? 'codeblock.content' : 'language-input', cursor: null })
      expected = raw + '\n\n' + (kind === 'code' ? fence + 'al' + raw + 'ter\n```\n' : 'te' + raw + 'ter\n')
    } else {
      await page.locator('.mu-codeblock-content').click()
      await page.keyboard.press('End')
      expected = raw + '\n\n' + fence + 'alpha' + raw + '\n```\n'
    }
    if (kind === 'plain') {
      await page.evaluate(async text => {
        const code = document.querySelector('.mu-codeblock-content') as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }
        const { muya } = code.__MUYA_BLOCK__
        const { read } = { async read() { return text } }
        const previous = muya.options.clipboardText
        muya.setOptions({ clipboardText: read })
        try {
          if (muya.options.clipboardText !== read) throw new Error('Plain text reader was not isolated')
          await muya.pasteAsPlainText()
        } finally {
          muya.setOptions({ clipboardText: previous })
        }
      }, payload.text)
    } else {
      await page.evaluate(data => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', data.text)
        clipboardData.setData('text/html', data.html)
        const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
        document.dispatchEvent(event)
        if (!event.defaultPrevented) throw new Error('Paste was not handled')
      }, payload)
    }
    await until(page, kind + ' replacement preserves exact Markdown', s => s.text === expected && !!s.dirty)
    if (kind === 'image') {
      await images.nth(1).waitFor()
      assert.equal(await images.count(), 2)
    }
    await page.keyboard.press('Control+s')
    await until(page, kind + ' replacement saved', s => !s.dirty && s.text === expected)
    assert.equal(readFileSync(note, 'utf8').replaceAll('\r\n', '\n'), expected)
    assert.deepEqual(readdirSync(assets), ['source.png'])
  }
}

const run = async() => {
  const [output, exe] = process.argv.slice(2)
  assert(output && isAbsolute(output) && exe && isAbsolute(exe))
  assert(relative(resolve('../..'), output).startsWith('..') || isAbsolute(relative(resolve('../..'), output)))
  mkdirSync(output, { recursive: true })
  const dir = mkdtempSync(join(output, 'clipboard-'))
  console.log(dir)
  const profile = join(dir, 'profile')
  const first = join(dir, 'source', '原图.md')
  const next = join(dir, 'target', '目标.md')
  const assets = join(dir, 'source', 'assets')
  const image = join(assets, 'source.png')
  const raw = '<img src="assets/source.png" alt="sample" title="caption" width="48" height="48" data-align="right">'
  const original = raw + '\n\ntarget\n\n## My Section\n\n```js\nconst value = 1\n```\n'
  mkdirSync(assets, { recursive: true })
  mkdirSync(join(dir, 'target', 'assets'), { recursive: true })
  copyFileSync(resolve('static/logo-96px.png'), image)
  writeFileSync(first, original)
  writeFileSync(next, 'destination\n')
  mkdirSync(profile)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: 'en', autoSave: false, openFilesInNewWindow: false,
    imageInsertAction: 'folder', imagePreferRelativeDirectory: true
  }))
  const host = await launchWindows(exe, profile, [first])
  const { page } = host
  try {
    page.setDefaultTimeout(12000)
    const missing: number[] = []
    page.on('response', response => {
      if (response.url().startsWith('http://mdre.localhost/image?') && !response.ok()) missing.push(response.status())
    })
    const picture = page.locator('.editor-component .mu-image-success img').first()
    await picture.waitFor()
    await page.evaluate(() => {
      const sample: ClipboardSample = { writes: [], refuse: false }
      Object.defineProperty(window, 'sample', { value: sample })
      const clipboard = window.electron.clipboard
      const substitute = {
        async writeText(text: string) {
          if (sample.refuse) return false
          sample.writes.push(text)
          return true
        },
        async readText() { return '' },
        async guessFilePath() { return '' },
        async beginImageCopy(marker?: string) {
          sample.marker = marker
          return 42
        },
        async writeImage(bytes: Uint8Array, options: { ticket?: number; text?: string; html?: string }) {
          Object.assign(sample, options, { png: Array.from(bytes) })
          return true
        },
        async cancelImageCopy(ticket: number) { sample.cancelled = ticket }
      }
      Object.assign(clipboard, substitute)
      // The code block captures its writer at mount time.
      const content = document.querySelector('.editor-component .mu-content') as HTMLElement & {
        __MUYA_BLOCK__: { muya: { options: { clipboardWriteText?: (text: string) => Promise<boolean> } } }
      }
      const options = content.__MUYA_BLOCK__.muya.options
      options.clipboardWriteText = substitute.writeText
      if (options.clipboardWriteText !== substitute.writeText ||
        Object.entries(substitute).some(([key, value]) => Reflect.get(window.electron.clipboard, key) !== value)) {
        throw new Error('Cannot isolate clipboard')
      }
      if (!window.isSecureContext || typeof navigator.clipboard?.write !== 'function' ||
        typeof navigator.clipboard.writeText !== 'function' || typeof ClipboardItem !== 'function') {
        throw new Error('Browser clipboard APIs unavailable')
      }
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    })

    const heading = page.locator('.mu-container > h2')
    const anchor = heading.locator('i.mu-copy-header-link')
    await heading.hover()
    await anchor.click()
    await page.waitForFunction(() => (window as unknown as EditorWindow).sample.writes.length === 1)
    await anchor.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => (window as unknown as EditorWindow).sample.writes.length === 2)
    await page.locator('.mu-code-block').hover()
    const copy = page.locator('button.mu-code-copy')
    await copy.click()
    await page.locator('button.mu-copy-success[aria-label="Copied"]').waitFor()
    const written = await page.evaluate(() => (window as unknown as EditorWindow).sample.writes)
    assert.deepEqual(written, ['#my-section', '#my-section', 'const value = 1'])
    await page.locator('button.mu-copy-success').waitFor({ state: 'detached' })
    await page.evaluate(() => { (window as unknown as EditorWindow).sample.refuse = true })
    await copy.click()
    await page.locator('button[data-copy-feedback="Copy failed. Please try again."]').waitFor()
    console.log('PASS mouse and keyboard heading links, code copy and failure feedback with isolated writers')

    await picture.click()
    const payload = await page.evaluate(() => {
      const clipboardData = new DataTransfer()
      const event = new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true })
      document.dispatchEvent(event)
      if (!event.defaultPrevented) throw new Error('Editor did not handle copy')
      return { text: clipboardData.getData('text/plain'), html: clipboardData.getData('text/html') }
    })
    assert.equal(payload.text, raw)
    assert.match(payload.html, /data-marktext-image/)
    await page.waitForFunction(() => (window as unknown as EditorWindow).sample.cancelled === 42)
    const sample = await page.evaluate(() => (window as unknown as EditorWindow).sample)
    assert(sample.marker && payload.html.includes('data-marktext-copy="' + sample.marker + '"'))
    assert.equal(sample.text, payload.text)
    assert.equal(sample.html, payload.html)
    assert.equal(sample.ticket, 42)
    const png = Buffer.from(sample.png ?? [])
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [96, 96])
    console.log('PASS raw Markdown, HTML marker and natural-size image data agree')

    const paste = async(label: string) => {
      const target = page.locator('.mu-paragraph-content').filter({ hasText: label }).first()
      await target.click()
      await page.keyboard.press('End')
      await target.evaluate((node, data) => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/html', data.html)
        clipboardData.setData('text/plain', data.text)
        node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
      }, payload)
    }
    await paste('target')
    await until(page, 'same-file paste retains the exact resized image', s => s.text.includes('target' + raw))
    assert.deepEqual(readdirSync(assets), ['source.png'])
    await page.keyboard.press('Control+z')
    await until(page, 'undo paste leaves one original image', s => s.text === original)
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::window::drop', [path]), next)
    await until(page, 'open target document', s => s.name === next)
    await paste('destination')
    // Frozen Windows Electron uses the native relative separator and
    // reserializes the image attributes. Check the complete resulting tag.
    const digest = createHash('sha1').update(readFileSync(image)).digest('hex')
    const file = join('assets', digest + '.png')
    const result = 'destination<img title="caption" src="' + file +
      '" alt="sample" width="48" height="48" data-align="right">\n'
    const pasted = await until(page, 'copy relative image across documents', s => s.text === result)
    assert.deepEqual(readFileSync(join(dir, 'target', file)), readFileSync(image))
    await page.keyboard.press('Control+s')
    await until(page, 'saved target includes the copied asset', s => !s.dirty && s.text === pasted.text)
    assert.equal(readFileSync(first, 'utf8'), original)
    assert.equal(readFileSync(next, 'utf8').replaceAll('\r\n', '\n'), result)
    await picture.waitFor()
    assert.equal(await picture.evaluate(el => (el as HTMLImageElement).naturalWidth), 96)
    await checkBlockCopy(page, dir)
    // Re-activate a document with a relative image, leave the caret next to
    // it, then switch both the directory and the editing mode in one step.
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::open-file', path, {}), next)
    await until(page, 're-open the saved document with its relative image', s => s.name === next && s.text === result)
    await picture.waitFor()
    const destination = page.locator('.mu-paragraph-content').filter({ hasText: 'destination' }).first()
    await destination.click({ position: { x: 2, y: 6 } })
    await page.keyboard.press('End')
    const reading = join(dir, 'read-only.md')
    writeFileSync(reading, 'Read only\n')
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::open-file', path, { readOnly: true }), reading)
    await until(page, 'activate read-only file from a different directory', s => s.name === reading && !!s.readOnly)
    await page.locator('.mu-editor[contenteditable="false"] .mu-paragraph-content').filter({ hasText: 'Read only' }).waitFor()
    await checkImageSelections(page, dir, raw)
    await checkImagePreview(page, dir, image)
    assert.deepEqual(missing, [], 'Outgoing relative images must not be requested from the incoming folder')
  } finally {
    await host.close()
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
