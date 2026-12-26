import { expect, test } from '@playwright/test'
import type { Page } from 'playwright'
import type { Muya } from '@muyajs/core'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { windowsSession } from '../parity/specHost'
import { sessionDialogs } from '../parity/sessionDialogs'
import { dropFiles } from '../parity/webview'
import { join } from 'node:path'
import { expectNoRendererErrors, launchElectron, typeIntoEditor, waitForEditor } from './helpers'

const markdown = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const content = document.querySelector('.editor-component .mu-content') as HTMLElement & {
      __MUYA_BLOCK__: { muya: Muya }
    }
    return content.__MUYA_BLOCK__.muya.getMarkdown()
  })

const dropImage = async(page: Page, pathname: string): Promise<void> => {
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.id = 'image-drop-fixture'
    input.hidden = true
    document.body.appendChild(input)
  })
  await page.locator('#image-drop-fixture').setInputFiles(pathname)
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('#image-drop-fixture')
    const target = document.querySelector<HTMLElement>('.editor-component .mu-content')
    const file = input?.files?.[0]
    if (!input || !target || !file) throw new Error('Image drop fixture is unavailable')
    const transfer = new DataTransfer()
    transfer.items.add(file)
    target.dispatchEvent(
      new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
        clientY: target.getBoundingClientRect().top
      })
    )
    input.remove()
  })
}

for (const outcome of ['prompt-cancel', 'native-cancel', 'saved', 'failed', 'copy-failed'] as const) {
  test(`relative-directory image drop: ${outcome}`, async() => {
    const root = mkdtempSync(join(tmpdir(), 'marktext-2561-'))
    const globalImages = join(root, 'global')
    mkdirSync(globalImages)
    const source = join(root, 'shot.png')
    writeFileSync(
      source,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      )
    )
    const document = join(root, 'demo.md')
    if (outcome === 'copy-failed') writeFileSync(join(root, 'demo.assets'), 'not a directory')
    const blocked = join(root, 'blocked')
    writeFileSync(blocked, 'not a directory')
    const { app, page } = await launchElectron([], {
      userDataDir: root,
      suppressErrorDialog: true,
      preferences: {
        language: 'en',
        imageInsertAction: 'folder',
        imagePreferRelativeDirectory: true,
        imageRelativeDirectoryBase: 'file',
        imageRelativeDirectoryName: '${filename}.assets'
      },
      userDataFiles: { 'dataCenter.json': JSON.stringify({ imageFolderPath: globalImages }) }
    })
    try {
      await waitForEditor(page)
      await typeIntoEditor(page, 'Draft')
      const original = await markdown(page)
      const expectedFile = process.platform === 'win32' ? original.replaceAll('\n', '\r\n') : original
      const onWindows = windowsSession(app)
      if (onWindows) {
        // Use an invalid Windows filename to make the real write fail
        // without granting the test picker access outside its profile.
        const target = outcome === 'failed' ? join(root, 'blocked?.md') : document
        await sessionDialogs(app, { saves: [outcome === 'native-cancel' ? null : target] })
        const location = await page.locator('.editor-component .mu-content').first().boundingBox()
        if (!location) throw new Error('Missing drop target')
        await dropFiles(page, location.x + 8, location.y + 2, [source])
      } else {
        await app.evaluate(
          ({ dialog }, { outcome, document, blocked }) => {
            dialog.showSaveDialog = async() => ({
              canceled: outcome === 'native-cancel',
              filePath: outcome === 'native-cancel' ? '' : outcome === 'failed' ? `${blocked}/demo.md` : document
            })
          },
          { outcome, document, blocked }
        )
        await dropImage(page, source)
      }
      const prompt = page.locator('.el-message-box')
      await expect(prompt).toBeVisible()
      await expect(prompt).toContainText(
        'Canceling will store the image in the global image directory.'
      )
      expect(await markdown(page)).toBe(original)
      expect(existsSync(document)).toBe(false)
      expect(readdirSync(globalImages)).toEqual([])
      await prompt
        .getByRole('button', { name: outcome === 'prompt-cancel' ? 'Cancel' : 'Save', exact: true })
        .click()
      await expect(prompt).toBeHidden()
      if (outcome === 'failed' || outcome === 'copy-failed') {
        await expect(page.locator(outcome === 'failed' ? '.editor-notifications' : '.mt-notification')).toBeVisible()
        expect(await markdown(page)).toBe(original)
        expect(readdirSync(globalImages)).toEqual([])
        if (outcome === 'copy-failed') expect(readFileSync(document, 'utf8')).toBe(expectedFile)
      } else {
        await expect(page.locator('.editor-component .mu-image-success')).toHaveCount(1)
        const inserted = await markdown(page)
        expect(inserted).not.toContain('loading-')
        const folder = outcome === 'saved' ? join(root, 'demo.assets') : globalImages
        const copies = readdirSync(folder)
        expect(copies).toHaveLength(1)
        expect(readFileSync(join(folder, copies[0]))).toEqual(readFileSync(source))
        const destination = join(outcome === 'saved' ? 'demo.assets' : globalImages, copies[0])
        // The Markdown writer escapes each Windows path separator.
        expect(inserted).toContain('![shot.png](' + destination.replaceAll('\\', '\\\\') + ')')
        if (outcome === 'saved') {
          expect(readFileSync(document, 'utf8')).toBe(expectedFile)
          expect(readdirSync(globalImages)).toEqual([])
        } else {
          expect(existsSync(document)).toBe(false)
        }
        await expect(page.locator('.title-bar .title .save-dot')).toHaveClass(/show/)
        await expect(page.locator('.mt-notification')).toHaveCount(0)
      }
      await expectNoRendererErrors(app)
    } finally {
      await app.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
}
