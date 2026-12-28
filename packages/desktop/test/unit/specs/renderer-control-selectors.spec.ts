// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Plugin } from 'vite'
import { describe, expect, it } from 'vitest'
import { rendererConfig } from '../../../renderer.vite.config'

const require = createRequire(import.meta.url)
const id = require.resolve('element-plus/dist/index.css').replaceAll('\\', '/')
const css = readFileSync(id, 'utf8')
const plugin = rendererConfig.plugins.find((item): item is Plugin =>
  !!item && typeof item === 'object' && 'name' in item && item.name === 'mdre-control-selectors')

async function transform(source: string, path: string) {
  if (typeof plugin?.transform !== 'function') throw new Error('Missing control selector transform')
  const result = await Reflect.apply(plugin.transform, {}, [source, path])
  return typeof result === 'string' ? result : result?.code ?? source
}

// Compare matching declarations in cascade order on controls and lookalikes.
function styles(source: string) {
  const { JSDOM } = require('jsdom')
  const document: Document = new JSDOM('<style>' + source + '</style>').window.document
  const rules = Array.from(document.styleSheets[0].cssRules)
    .filter((rule): rule is CSSStyleRule => 'selectorText' in rule && 'style' in rule)
  return (html: string, property: string) => {
    document.body.innerHTML = html
    const target = document.querySelector('[data-target]')
    if (!target) throw new Error('Missing control')
    return rules.filter(rule => rule.style.getPropertyValue(property) && target.matches(rule.selectorText))
      .map(rule => rule.style.cssText)
  }
}

describe('renderer control selectors', () => {
  it('retains control styles without matching unrelated classes or sibling spans', async() => {
    const before = styles(css)
    const after = styles(await transform(css, id))
    const check = (control: string, unrelated: string, prop = 'margin-left') => {
      const value = before(control, prop)
      expect(value.length, control).toBeGreaterThan(0)
      expect(before(unrelated, prop), unrelated).toEqual(value)
      expect(after(control, prop), control).toEqual(value)
      expect(after(unrelated, prop), unrelated).not.toEqual(value)
    }

    for (const size of ['large', 'small']) {
      for (const action of ['increase', 'decrease']) {
        const input = (variant: string) => `<div class="el-input-number is-controls-right ${variant}">
          <span class="el-input-number__${action}" data-target></span></div>`
        check(input('el-input-number--' + size), input('other-el-input-number--' + size), '--el-input-number-controls-height')
      }
    }
    for (const button of ['el-button', 'el-button--large', 'el-button--small', 'el-link',
      'el-radio-button__inner', 'el-checkbox-button__inner']) {
      const icon = (name: string) => `<div class="${button}"><i class="${name}"></i><span data-target></span></div>`
      check(icon('el-icon--left'), icon('other-el-icon--left'))
      expect(after(icon('el-icon'), 'margin-left')).toEqual(before(icon('el-icon'), 'margin-left'))
    }
    const actions = (name: string) => `<div class="el-upload-list--picture-card"><div class="el-upload-list__item-actions">
      <span class="${name}"></span><span data-target></span></div></div>`
    check(actions('el-upload-list__item-preview'), actions('other-el-upload-list__item-preview'))
  })

  it('leaves ordinary stylesheets alone', async() => {
    const local = '.el-button [class*=el-icon]+span{margin-left:2px}'
    expect(await transform(local, '/src/index.css')).toBe(local)
  })
})
