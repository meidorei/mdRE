import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { launchWithMarkdown, expectNoRendererErrors, pressHistoryShortcut } from './helpers'
import { headingClipboard } from '../parity/readingClipboard'

// Follow the heading key through the TOC store and the desktop write call.
// Isolated tests read at the IPC boundary. Normal Electron tests read from the OS.
const HEADING = '.mu-container > h2'
const COPY_LINK = `${HEADING} > i.mu-copy-header-link`

const DOC = '## My Section\n\nA paragraph under the heading.\n'

test.describe('Heading hover-to-copy anchor affordance (item 241)', () => {
  let app: ElectronApplication
  let page: Page
  let clipboard: Awaited<ReturnType<typeof headingClipboard>>

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(DOC, { suppressErrorDialog: true })
    app = launched.app
    page = launched.page
    clipboard = await headingClipboard(app, page)
    await page.waitForSelector(COPY_LINK, { state: 'attached', timeout: 15000 })
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('the heading renders an accessible copy-anchor affordance', async() => {
    const info = await page.evaluate((selector) => {
      const el = document.querySelector(selector) as HTMLElement | null
      if (!el) return null
      return {
        role: el.getAttribute('role'),
        tabindex: el.getAttribute('tabindex'),
        ariaLabel: el.getAttribute('aria-label'),
        hasIcon: !!el.querySelector('img.mu-icon-inner')
      }
    }, COPY_LINK)

    expect(info).not.toBeNull()
    // role/tabindex make it an operable, focusable button (mirrors the engine
    // parity spec); the icon image is the visible affordance.
    expect(info?.role).toBe('button')
    expect(info?.tabindex).toBe('0')
    expect(info?.ariaLabel).toBeTruthy()
    expect(info?.hasIcon).toBe(true)
  })

  test('hovering the heading then clicking the affordance copies "#<githubSlug>"', async() => {
    // Clear the clipboard to a known sentinel so we can prove the write came
    // from this interaction and not a stale value.
    await clipboard.seed('sentinel-before-copy')
    await expect.poll(clipboard.read).toBe('sentinel-before-copy')

    // Hover the heading first to mirror the real reveal-on-hover affordance,
    // then click the now-visible copy icon.
    await page.hover(HEADING)
    await page.click(COPY_LINK)

    await expect.poll(clipboard.read, { timeout: 8000 }).toBe('#my-section')

    await expectNoRendererErrors(app)
  })

  test('the copied anchor starts with "#" and matches the heading github slug', async() => {
    await clipboard.seed('')
    await expect.poll(clipboard.read).toBe('')

    await page.hover(HEADING)
    await page.click(COPY_LINK)

    await expect.poll(clipboard.read, { timeout: 8000 }).not.toBe('')
    const copied = await clipboard.read()
    expect(copied.startsWith('#')).toBe(true)

    // The slug must derive from the heading text ("My Section" -> "my-section"),
    // proving the engine key resolved to the matching listToc entry rather than
    // some unrelated heading.
    expect(copied).toBe('#my-section')

    await expectNoRendererErrors(app)
  })

  test('activating the affordance via keyboard (Enter) also copies the anchor', async() => {
    await clipboard.seed('keyboard-sentinel')
    await expect.poll(clipboard.read).toBe('keyboard-sentinel')

    await page.focus(COPY_LINK)
    await page.keyboard.press('Enter')

    await expect.poll(clipboard.read, { timeout: 8000 }).toBe('#my-section')

    await expectNoRendererErrors(app)
  })

  test('copy follows a formatted heading rename and undo', async() => {
    const heading = page.locator(HEADING)
    const copy = page.locator(COPY_LINK)
    const check = async(expected: string) => {
      await clipboard.seed('before-copy')
      await heading.hover()
      await copy.click()
      await expect.poll(clipboard.read).toBe(expected)
    }

    await heading.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' **计划**')
    await expect(heading).toContainText('计划')
    await check('#my-section-计划')
    await heading.click()
    await pressHistoryShortcut(app, page, 'undo')
    await expect(heading).not.toContainText('计划')
    await expect(heading).toContainText('My Section')
    await check('#my-section')
    await expectNoRendererErrors(app)
  })
})
