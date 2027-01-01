// Regression guard for issue #4356: TypeError: Cannot read properties of
// null (reading 'length') in FORMAT_LINK_CLICK.
//
// A markdown link with a custom protocol (e.g. sambesi://) gets its href
// stripped by myRE's sanitizeHyperlink (DOMPurify protocol allowlist), so
// getLinkInfo returns href: null. Clicking the linkTools popover's "jump"
// button then forwarded { href: null } to the editor store, which crashed on
// data.href.length (packages/desktop/src/renderer/src/store/editor.ts).
//
// The desktop hint must not recover a stripped href from the Markdown source.
import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import {
  launchWithMarkdown,
  clearRendererErrors,
  expectNoRendererErrors
} from './helpers'

const CUSTOM_PROTOCOL_DOC =
  '# Repro\n\n[sambesi://localhost/node/11164](sambesi://localhost/node/11164)\n'

const ANCHOR_LINK_DOC = '# Top\n\nsome text\n\n[go to top](#top)\n'

test.describe('Issue #4356: link preview with an unsupported protocol href', () => {
  let app: ElectronApplication
  let page: Page

  test.afterEach(async() => {
    if (app) await app.close()
  })

  test('a stripped link has no preview or jump action and does not crash', async() => {
    const launched = await launchWithMarkdown(CUSTOM_PROTOCOL_DOC, {
      suppressErrorDialog: true
    })
    app = launched.app
    page = launched.page
    await clearRendererErrors(app)

    const link = page.locator('span.mu-link').first()
    await link.waitFor({ state: 'visible', timeout: 10000 })
    await link.hover()

    await expect(link).not.toHaveAttribute('href', /.+/)
    await page.waitForTimeout(500)
    await expect(page.locator('.mu-link-tools-container')).toBeHidden()
    await expect(page.locator('.link-hint')).toBeHidden()
    await link.click({ modifiers: ['ControlOrMeta'] })
    await expectNoRendererErrors(app)
  })

  test('anchor links show the heading and modifier-click does not crash', async() => {
    const launched = await launchWithMarkdown(ANCHOR_LINK_DOC, {
      suppressErrorDialog: true
    })
    app = launched.app
    page = launched.page
    await clearRendererErrors(app)

    const link = page.locator('span.mu-link').first()
    await link.waitFor({ state: 'visible', timeout: 10000 })
    await link.hover()

    await expect(page.locator('.link-hint')).toHaveText('This document · Top')
    await expect(page.locator('.mu-link-tools-container')).toBeHidden()
    await link.click({ modifiers: ['ControlOrMeta'] })
    await expect(page.locator('.link-hint')).toBeHidden()

    // Give a (potential) error time to propagate over IPC.
    await page.waitForTimeout(500)
    await expectNoRendererErrors(app)
  })
})
