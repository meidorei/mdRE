import { expect, test } from '@playwright/test'
import type { Locator, Page } from 'playwright'
import {
  clickMenuById, enterSourceMode, exitSourceMode, expectNoRendererErrors, getMarkdownContent,
  launchWithMarkdown, openPreferencesWindow, sendIpcToRenderer, sizeEditor
} from './helpers'

// Inspect the real snapshot animation before it ends, independent of frame rate.
const reveal = async(page: Page) => {
  const result = await page.waitForFunction(() => {
    for (const { effect } of document.getAnimations()) {
      if (!(effect instanceof KeyframeEffect) || effect.pseudoElement !== '::view-transition-new(root)') continue
      const frames = effect.getKeyframes()
      if (!frames[0]?.clipPath) continue
      return {
        paths: frames.map(frame => frame.clipPath),
        width: innerWidth,
        height: innerHeight,
        blend: getComputedStyle(document.documentElement, '::view-transition-old(root)').mixBlendMode,
        overlay: !!document.querySelector('.dialog-fade-leave-active')?.checkVisibility({ visibilityProperty: true })
      }
    }
    return null
  }, undefined, { timeout: 5000 })
  const snapshot = await result.jsonValue()
  if (!snapshot) throw new Error('Missing theme transition keyframes')
  return snapshot
}

const expectClickReveal = async(page: Page, choice: Locator): Promise<void> => {
  const click = await choice.evaluateHandle(node => {
    const point = { x: -1, y: -1 }
    node.addEventListener('click', event => {
      if (event instanceof MouseEvent) {
        point.x = event.clientX
        point.y = event.clientY
      }
    }, { once: true })
    return point
  })
  const [snapshot] = await Promise.all([reveal(page), choice.click({ position: { x: 18, y: 12 } })])
  const { x, y } = await click.jsonValue()
  const { width, height, paths, blend, overlay } = snapshot
  const radius = Math.ceil(Math.max(
    Math.hypot(x, y), Math.hypot(width - x, y), Math.hypot(x, height - y), Math.hypot(width - x, height - y)
  ))
  expect(paths).toEqual([`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`])
  expect(blend).toBe('normal')
  expect(overlay).toBe(false)
}

test('palette and picker reveal the new theme from the chosen item', async() => {
  const { app, page } = await launchWithMarkdown('# Theme reveal\n', {
    preferences: { theme: 'dracula', followSystemTheme: false }, suppressErrorDialog: true
  })
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(page.locator('body')).toHaveClass(/dark/)
    await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
    await sendIpcToRenderer(app, 'mt::show-command-palette')
    const commands = page.locator('.command-palette')
    await commands.getByText('Change Theme', { exact: true }).click()
    await expectClickReveal(page, commands.locator('.command-item').filter({ hasText: 'Cadmium Light' }))
    await expect(page.locator('body')).not.toHaveClass(/dark/)
    const settings = await openPreferencesWindow(app)
    await settings.emulateMedia({ reducedMotion: 'no-preference' })
    await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
    await settings.locator('#setting-theme .selected-theme').click()
    await settings.getByRole('textbox', { name: 'Search themes', exact: true }).fill('Dracula')
    await expectClickReveal(settings, settings.getByRole('button', { name: 'Dracula', exact: true }))
    await expect(page.locator('body')).toHaveClass(/dark/)
    await expect(settings.locator('html')).not.toHaveClass(/theme-reveal/)
    await expect(settings.locator('#setting-theme .selected-theme')).toBeFocused()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('a new choice or reduced motion can interrupt a reveal without losing the theme', async() => {
  const { app, page } = await launchWithMarkdown('Theme changes\n', {
    preferences: { theme: 'light', followSystemTheme: false }, suppressErrorDialog: true
  })
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const [snapshot] = await Promise.all([
      reveal(page),
      sendIpcToRenderer(app, 'mt::user-preference', { theme: 'nord' }, [0, 0])
    ])
    expect(snapshot.paths[0]).toBe('circle(0px at 0px 0px)')
    await clickMenuById(app, 'light')
    await expect(page.locator('body')).not.toHaveClass(/dark/)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
    await clickMenuById(app, 'dracula')
    await expect(page.locator('body')).toHaveClass(/dark/)
    await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.evaluate(() => {
      Object.defineProperty(document, 'startViewTransition', { value: undefined })
    })
    await clickMenuById(app, 'light')
    await expect(page.locator('body')).not.toHaveClass(/dark/)
    await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('resizing mid-reveal releases the snapshot before another theme change', async() => {
  const { app, page } = await launchWithMarkdown('Resize\n', {
    preferences: { theme: 'light', followSystemTheme: false }, suppressErrorDialog: true
  })
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await clickMenuById(app, 'nord')
    const first = await page.waitForFunction(() => {
      const animation = document.getAnimations().find(({ effect }) =>
        effect instanceof KeyframeEffect && effect.pseudoElement === '::view-transition-new(root)' &&
        effect.getKeyframes()[0]?.clipPath)
      // Keep the animation alive until the resize interrupts the transition.
      animation?.pause()
      return animation
    })
    await sizeEditor(app, page, 871, 605)
    await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
    expect(await first.evaluate(animation => animation?.playState)).toBe('idle')
    await Promise.all([reveal(page), clickMenuById(app, 'light')])
    await expect(page.locator('body')).not.toHaveClass(/dark/)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('changing theme keeps source input focused and updates diagrams on return', async() => {
  const markdown = 'First line\n\n```mermaid\nflowchart LR\n    A --> B\n```\n'
  const { app, page } = await launchWithMarkdown(markdown, {
    preferences: { theme: 'light', followSystemTheme: false }, suppressErrorDialog: true
  })
  try {
    const connector = page.locator('.mu-diagram-preview .flowchart-link').first()
    await expect(connector).toHaveCSS('stroke', 'rgb(51, 51, 51)')
    await page.locator('.mu-paragraph-content').first().click()
    await enterSourceMode(page, app)
    const input = page.locator('.source-code .CodeMirror textarea')
    await expect(input).toBeFocused()
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('Shift+End')
    await clickMenuById(app, 'dracula')
    await expect(page.locator('.source-code .CodeMirror')).toHaveClass(/cm-s-railscasts/)
    await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
    await expect(input).toBeFocused()
    await page.keyboard.type('Replacement')
    expect(await getMarkdownContent(page, app)).toBe(markdown.replace('First line', 'Replacement'))
    await page.keyboard.press('Control+z')
    expect(await getMarkdownContent(page, app)).toBe(markdown)
    await exitSourceMode(page, app)
    await expect(connector).toHaveCSS('stroke', 'rgb(211, 211, 211)')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})
