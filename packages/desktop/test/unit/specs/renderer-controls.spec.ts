import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createApp } from 'vue'
import { expect, it } from 'vitest'
import { controls } from '@/controls'

it('registers every Element Plus control referenced by the shared renderer', () => {
  const app = createApp({})
  app.use(controls)
  const root = resolve(__dirname, '../../../src/renderer/src')
  const names = new Set<string>()
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.vue')) continue
    const source = readFileSync(resolve(root, file), 'utf8')
    for (const tag of source.matchAll(/<(el-[\w-]+|El[A-Z]\w*)(?=[\s/>])/g)) {
      const name = tag[1].replace(/(^|-)(\w)/g, (_, _prefix, letter: string) => letter.toUpperCase())
      names.add(name)
    }
  }
  expect(names.has('ElConfigProvider')).toBe(true)
  expect([...names].filter(name => !app.component(name))).toEqual([])
  expect(app.config.globalProperties.$notify).toBeTypeOf('function')
  expect(app.config.globalProperties.$msgbox).toBeTypeOf('function')
})
