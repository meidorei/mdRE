import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import type CodeMirror from 'codemirror'
import { sizeEditor, clickMenuById, enterSourceMode, launchWithMarkdown, sendIpcToRenderer } from './helpers'

const MARKDOWN = Array.from({ length: 12 }, (_, index) =>
  `# Section ${index + 1}\n\n${'Wrapped paragraph text for testing layout changes. '.repeat(30)}\n\n`
).join('')
let app: ElectronApplication
let page: Page

test.beforeEach(async() => {
  ;({ app, page } = await launchWithMarkdown(MARKDOWN, { windowLayout: { showSideBar: true },
    preferences: { language: 'en', tocPosition: 'left', editorLineWidth: '100%' }
  }))
  await sizeEditor(app, page, 1280, 800)
  await sendIpcToRenderer(app, 'mt::set-view-layout', { sideBarWidth: 280 })
  await expect(page.locator('.document-outline')).toHaveClass(/is-expanded/)
})
test.afterEach(async() => { await app?.close() })

test('find and replace stay reachable with both navigation panes open', async() => {
  await sizeEditor(app, page, 550, 350)
  const workspace = page.locator('.editor-with-tabs > .container')
  await expect.poll(() => workspace.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0)
  const top = await page.locator('.document-body').evaluate(el => el.getBoundingClientRect().top)
  await sendIpcToRenderer(app, 'mt::editor-edit-action', 'find')
  const bar = page.locator('.search-bar')
  await expect(bar.locator('.search input')).toBeFocused()
  await expect(bar).toBeInViewport({ ratio: 1 })
  await bar.locator('.left-arrow').click()
  await expect(bar.locator('.replace input')).toBeVisible()
  await expect(bar).toBeInViewport({ ratio: 1 })
  await workspace.evaluate(el => { el.scrollLeft = el.scrollWidth })
  await expect(bar.locator('.close-search')).toBeInViewport({ ratio: 1 })
  await bar.locator('.close-search').click()
  await expect(bar).toBeHidden()
  await expect.poll(() => page.locator('.document-body').evaluate(el => el.getBoundingClientRect().top)).toBe(top)
})

for (const position of ['left', 'right']) {
  test(`${position} outline preserves readable content at the minimum window width`, async() => {
    await page.evaluate(tocPosition => {
      const root = document.querySelector('#app') as Element & { __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, { outlinePosition: string }> } } } } }
      root.__vue_app__.config.globalProperties.$pinia._s.get('layout')!.outlinePosition = tocPosition
    }, position)
    if (position === 'right') await expect(page.locator('.document-outline')).toHaveClass(/is-right/)
    await sizeEditor(app, page, 550, 800)
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(550)
    await expect.poll(() => page.locator('.document-body').evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(320)
    const bounds = await page.evaluate(() => {
      const column = document.querySelector('.mu-container') as HTMLElement
      const style = getComputedStyle(column)
      const workspace = document.querySelector('.editor-with-tabs > .container') as HTMLElement
      return {
        contentWidth: column.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        overflow: workspace.scrollWidth - workspace.clientWidth,
        canScroll: getComputedStyle(workspace).overflowX === 'auto'
      }
    })
    expect(bounds.contentWidth).toBeGreaterThan(100)
    expect(bounds.overflow).toBeGreaterThan(0)
    expect(bounds.canScroll).toBe(true)
    await page.locator('.editor-with-tabs > .container').evaluate(el => { el.scrollLeft = el.scrollWidth })
    await expect.poll(() => page.locator('.editor-with-tabs > .container').evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
    await expect(page.locator('.document-outline')).toHaveClass(/is-expanded/)
    await enterSourceMode(page, app)
    await expect.poll(() => page.locator('.source-code').evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(320)
    await sizeEditor(app, page, 1280, 800)
    await expect.poll(() => page.locator('.document-outline').evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(219)
    await expect.poll(() => page.locator('.editor-with-tabs > .container').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  })
}

const headingMeasurement = () => page.evaluate(() => {
  const wrapper = document.querySelector('.source-code .CodeMirror') as HTMLElement & { CodeMirror: CodeMirror.Editor }
  const target = Array.from(wrapper.querySelectorAll('.CodeMirror-line')).find(el => el.textContent === '# Section 8')
  if (!target) throw new Error('Missing source heading')
  const expectedLine = wrapper.CodeMirror.getValue().split('\n').indexOf('# Section 8')
  const actualLine = wrapper.CodeMirror.lineAtHeight(target.getBoundingClientRect().top + 1, 'window')
  return { expectedLine, actualLine }
})
const expectAccurateHeading = async(): Promise<void> => {
  await expect.poll(headingMeasurement).toEqual({ expectedLine: 28, actualLine: 28 })
  await page.evaluate(() => {
    const container = document.querySelector('.source-code') as HTMLElement
    const target = Array.from(container.querySelectorAll('.CodeMirror-line')).find(el => el.textContent === '# Section 8')
    if (!target) throw new Error('Missing source heading')
    container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top - 30
  })
  await page.locator('.source-code').dispatchEvent('scroll')
  await expect(page.locator('.side-bar-toc .is-current > .el-tree-node__content .el-tree-node__label')).toHaveText('Section 8')
}

test('source heading measurements follow larger and smaller code fonts at the same width', async() => {
  await enterSourceMode(page, app)
  await expectAccurateHeading()
  const source = page.locator('.source-code .CodeMirror')
  const width = await source.evaluate(el => el.clientWidth)
  const heading = source.locator('.CodeMirror-line').filter({ hasText: '# Section 8' })
  const offset = () => heading.evaluate(node => {
    const pane = node.closest('.source-code')
    if (!pane) throw new Error('Missing source view')
    return node.getBoundingClientRect().top - pane.getBoundingClientRect().top
  })
  const initialOffset = await offset()
  // A pending window resize can make CodeMirror measure the new font before
  // ResizeObserver runs. Exercise its setSize path without relying on a timer.
  await source.evaluate(el => {
    const sheet = document.querySelector('#ag-common-style')
    if (!sheet) throw new Error('Missing editor styles')
    const observer = new MutationObserver(() => {
      if (getComputedStyle(el).fontSize !== '20px') return
      observer.disconnect()
      const cm = (el as HTMLElement & { CodeMirror: CodeMirror.Editor }).CodeMirror
      cm.setSize(null, null)
    })
    observer.observe(sheet, { childList: true })
  })
  for (const codeFontSize of [20, 12]) {
    await page.evaluate(size => {
      window.electron.ipcRenderer.send('mt::set-user-preference', { codeFontSize: size })
    }, codeFontSize)
    await expect(source).toHaveCSS('font-size', `${codeFontSize}px`)
    expect(await source.evaluate(el => el.clientWidth)).toBe(width)
    await expect.poll(headingMeasurement).toEqual({ expectedLine: 28, actualLine: 28 })
    await expect.poll(async() => Math.abs(await offset() - initialOffset)).toBeLessThan(4)
    await expect(page.locator('.side-bar-toc .is-current > .el-tree-node__content')).toHaveText('Section 8')
  }
})

test('source heading measurements follow outline dragging without a window resize', async() => {
  await enterSourceMode(page, app)
  await expectAccurateHeading()
  const separator = page.getByRole('separator', { name: 'Resize table of contents' })
  const bounds = await separator.boundingBox()
  if (!bounds) throw new Error('Missing outline divider')
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 300, y, { steps: 10 })
  await page.mouse.up()
  await expectAccurateHeading()
})

test('resizing a wrapped source document settles without a ResizeObserver loop', async() => {
  const notices = await page.evaluateHandle(() => {
    const errors: string[] = []
    window.addEventListener('error', event => {
      if (event.message.includes('ResizeObserver')) errors.push(event.message)
    })
    return errors
  })
  await enterSourceMode(page, app)
  await expectAccurateHeading()
  const divider = page.getByRole('separator', { name: 'Resize table of contents' })
  await divider.press('End')
  const width = () => page.locator('.document-outline').evaluate(el => el.getBoundingClientRect().width)
  await expect.poll(width).toBe(600)
  // The outline shrinks as the horizontal scrollbar appears and disappears.
  await sizeEditor(app, page, 850, 800)
  await expect.poll(width).toBeLessThan(600)
  await expectAccurateHeading()
  await sizeEditor(app, page, 1280, 800)
  await expect.poll(width).toBe(600)
  await divider.press('Home')
  await expect.poll(width).toBe(180)
  await expectAccurateHeading()
  await page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(await notices.jsonValue()).toEqual([])
})

test('source heading measurements follow outline toggles without remounting', async() => {
  await enterSourceMode(page, app)
  await expectAccurateHeading()
  await clickMenuById(app, 'tocMenuItem')
  await expectAccurateHeading()
  await clickMenuById(app, 'tocMenuItem')
  await expectAccurateHeading()
})
