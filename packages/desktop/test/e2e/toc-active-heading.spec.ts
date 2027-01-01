import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { makeRoomForOutline, launchWithMarkdown, clickMenuById, enterSourceMode, waitForEditor } from './helpers'

const DOC = [
  '# Introduction',
  '',
  'Some intro text here.',
  '',
  '## Getting Started',
  '',
  'Getting started content paragraph one.',
  '',
  'Getting started content paragraph two.',
  '',
  '### Prerequisites',
  '',
  'You need Node.js installed.',
  '',
  '## Advanced Usage',
  '',
  'Advanced content paragraph one.',
  '',
  'Advanced content paragraph two.',
  '',
  '### Configuration',
  '',
  'Configuration details here.',
  '',
  '### Plugins',
  '',
  'Plugins details here.',
  '',
  '## Conclusion',
  '',
  'Wrapping up.',
  ''
].join('\n')

const getHighlightedTocLabel = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const current = document.querySelector(
      '.side-bar-toc .el-tree-node.is-current > .el-tree-node__content .el-tree-node__label'
    ) as HTMLElement | null
    return current ? current.textContent.trim() : null
  })

// A rendered ATX heading keeps its `# ` markers in separate spans, so match the
// `.mu-atxheading-content` child that carries the visible text.
const clickHeadingInEditor = async(page: Page, text: string): Promise<void> => {
  let el = page.locator('.mu-atxheading-content').filter({ hasText: text }).first()
  if (await el.count() === 0) {
    el = page.locator('.mu-container h1, .mu-container h2, .mu-container h3')
      .filter({ hasText: text }).first()
  }
  await el.click()
}

const showSidebar = async(app: ElectronApplication, page: Page): Promise<void> => {
  const visible = await page.evaluate(() => {
    const el = document.querySelector('.side-bar') as HTMLElement | null
    return !!(el && el.offsetParent !== null)
  })
  if (!visible) {
    await clickMenuById(app, 'sideBarMenuItem')
    await page.waitForFunction(
      () => {
        const el = document.querySelector('.side-bar') as HTMLElement | null
        return !!(el && el.offsetParent !== null)
      },
      null,
      { timeout: 5000 }
    )
  }
}

for (const source of [false, true]) {
  test(`jumping to adjacent headings keeps the requested row until scrolling in ${source ? 'source' : 'rendered'} mode`, async() => {
    const markdown = '## A\n#### B\n##### C\n## D\n\n' + 'More text for scrolling.\n\n'.repeat(50)
    const { app, page } = await launchWithMarkdown(markdown, { windowLayout: { showSideBar: true } })
    try {
      await makeRoomForOutline(app, page)
      if (source) await enterSourceMode(page, app)
      const pane = page.locator(source ? '.source-code' : '.editor-component')
      const heading = pane.locator(source ? '.CodeMirror-line' : '.mu-container > h4').filter({ hasText: 'B' })
      const current = page.locator('.side-bar-toc .is-current > .el-tree-node__content')
      await page.locator('.side-bar-toc').getByText('B', { exact: true }).click()
      await expect.poll(async() => {
        const top = await pane.evaluate(el => el.getBoundingClientRect().top)
        return await heading.evaluate(el => el.getBoundingClientRect().top) - top
      }).toBeCloseTo(source ? 50 : 24, -1)
      await expect(current).toHaveText('B')
      await pane.hover()
      await page.mouse.wheel(0, 400)
      await expect.poll(() => pane.evaluate(el => el.scrollTop)).toBeGreaterThan(200)
      await expect(current).toHaveText('D')
    } finally {
      await app.close()
    }
  })
}

test.describe('TOC active heading highlight', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(DOC)
    app = launched.app
    page = launched.page
    await makeRoomForOutline(app, page)
    await waitForEditor(page)
    await showSidebar(app, page)
    await page.waitForSelector('.side-bar-toc .el-tree', { state: 'visible', timeout: 10000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.side-bar-toc .el-tree-node__label').length >= 6,
      null,
      { timeout: 10000 }
    )
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('clicking a heading in the editor highlights the corresponding TOC entry', async() => {
    await clickHeadingInEditor(page, 'Getting Started')
    await expect
      .poll(() => getHighlightedTocLabel(page), { timeout: 5000 })
      .toBe('Getting Started')
  })

  test('moving to a different heading updates the highlight', async() => {
    await clickHeadingInEditor(page, 'Advanced Usage')
    await expect
      .poll(() => getHighlightedTocLabel(page), { timeout: 5000 })
      .toBe('Advanced Usage')
  })

  test('clicking inside a nested heading highlights the nested entry', async() => {
    await clickHeadingInEditor(page, 'Configuration')
    await expect
      .poll(() => getHighlightedTocLabel(page), { timeout: 5000 })
      .toBe('Configuration')
  })

  test('the current heading uses the selected background and heading color of the theme', async() => {
    await clickHeadingInEditor(page, 'Getting Started')
    await expect
      .poll(() => getHighlightedTocLabel(page), { timeout: 5000 })
      .toBe('Getting Started')

    const current = page.locator('.side-bar-toc .el-tree-node.is-current > .el-tree-node__content')
    const colors = await page.locator('.side-bar-toc').evaluate(panel => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--ui-ink)'
      probe.style.backgroundColor = 'var(--ui-selected)'
      panel.appendChild(probe)
      const { color, backgroundColor } = getComputedStyle(probe)
      probe.remove()
      return { color, backgroundColor }
    })
    await expect(current.locator('.el-tree-node__label')).toHaveCSS('color', colors.color)
    await expect(current).toHaveCSS('background-color', colors.backgroundColor)
    await expect(current).toHaveCSS('font-weight', '600')
  })

  // Runs last: it grows the document. Regression — heading positions were
  // measured once per TOC change, and typing body text changes no TOC entry.
  test('the highlight stays on the section being typed into', async() => {
    await page.locator('.mu-container p', { hasText: 'Some intro text here.' }).first().click()
    await expect
      .poll(() => getHighlightedTocLabel(page), { timeout: 5000 })
      .toBe('Introduction')

    // Enough lines to push `## Getting Started` well past where it started.
    await page.keyboard.press('End')
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Enter')
      await page.keyboard.type(`filler line ${i}`)
    }

    await expect
      .poll(() => getHighlightedTocLabel(page), { timeout: 5000 })
      .toBe('Introduction')
  })
})
