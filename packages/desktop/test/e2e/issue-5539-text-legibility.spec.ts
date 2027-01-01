import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { launchWithMarkdown, clickMenuById, setSourceMarkdown } from './helpers'

// #5539 — code-block text rendered at `--editor-color-50`, so it was both too
// faint to read and, being alpha-composited, blurry (the failure mode
// #4466/#4631 fixed for body text).
test.describe('Issue #5539 editor text legibility', () => {
  let app: ElectronApplication
  let page: Page

  const readColors = async(): Promise<Record<string, string>> => {
    return await page.evaluate(() => {
      const read = (selector: string): string => {
        const el = document.querySelector(selector) as HTMLElement | null
        return el ? getComputedStyle(el).color : ''
      }
      return {
        code: read('.editor-component .mu-code-block code.mu-code .mu-content'),
        math: read('.editor-component .mu-math-container'),
        frontMatter: read('.editor-component .mu-frontmatter')
      }
    })
  }

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('# code contrast\n')
    app = launched.app
    page = launched.page
    await setSourceMarkdown(
      page,
      app,
      '---\ntitle: front matter\n---\n\n```text\n10H read DATA+CS\n```\n\n$$\na^2 + b^2\n$$\n'
    )
    await page.waitForSelector('.editor-component .mu-code-block code.mu-code .mu-content', {
      timeout: 15000
    })
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  // Legacy light themes must use the same opaque Prism foreground as Light.
  for (const theme of ['light', 'ayu-light', 'dark', 'graphite']) {
    test(`${theme} renders code block text opaque at full strength`, async() => {
      if (theme === 'light' || theme === 'dark') {
        await clickMenuById(app, theme)
      } else {
        await page.evaluate(theme => window.electron.ipcRenderer.send('mt::set-user-preference', { theme }), theme)
        await page.waitForFunction(async theme =>
          (await window.electron.ipcRenderer.invoke('mt::preferences::get')).theme === theme, theme)
      }
      const active = theme === 'dark' ? 'dark' : 'light'
      const expected = active === 'dark' ? 'rgb(248, 248, 242)' : 'rgb(77, 77, 77)'
      await expect(page.locator('#ag-theme')).toHaveAttribute('data-theme', active)
      await expect.poll(async() => (await readColors()).code, { timeout: 10000 }).toBe(expected)

      const colors = await readColors()
      expect(colors.math).toBe(expected)
      expect(colors.frontMatter).toBe(expected)
    })
  }
})
