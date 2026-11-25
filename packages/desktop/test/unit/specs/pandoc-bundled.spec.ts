// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setPlatform } from '../commandFixtures'

const platform = process.platform
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
let temporary: string
let resources: string
let programFiles: string

const writeBinary = (filename: string): string => {
  mkdirSync(path.dirname(filename), { recursive: true })
  writeFileSync(filename, '', { mode: 0o755 })
  return filename
}

const setupBundledPandoc = (): string => writeBinary(path.join(resources, 'pandoc', 'pandoc.exe'))
const setupSystemPandoc = (): string => writeBinary(path.join(programFiles, 'Pandoc', 'pandoc.exe'))

beforeEach(() => {
  temporary = mkdtempSync(path.join(tmpdir(), 'mdre-pandoc-'))
  resources = path.join(temporary, 'resources')
  programFiles = path.join(temporary, 'Program Files')
  Object.defineProperty(process, 'resourcesPath', { configurable: true, value: resources })
  setPlatform('win32')
  vi.stubEnv('ProgramFiles', programFiles)
  vi.stubEnv('MARKTEXT_PANDOC', undefined)
  vi.resetModules()
})

afterEach(() => {
  setPlatform(platform)
  if (originalResourcesPath) {
    Object.defineProperty(process, 'resourcesPath', originalResourcesPath)
  } else {
    Reflect.deleteProperty(process, 'resourcesPath')
  }
  vi.unstubAllEnvs()
  rmSync(temporary, { recursive: true, force: true })
})

describe('bundled Windows Pandoc', () => {
  it('takes precedence over a system installation', async() => {
    setupSystemPandoc()
    const command = setupBundledPandoc()
    const { resolvePandocCommand } = await import('main_renderer/utils/pandoc')
    await expect(resolvePandocCommand()).resolves.toEqual({ command })
  })

  it('preserves a valid explicit override', async() => {
    setupBundledPandoc()
    const command = writeBinary(path.join(temporary, 'custom', 'pandoc.exe'))
    vi.stubEnv('MARKTEXT_PANDOC', command)
    const { resolvePandocCommand } = await import('main_renderer/utils/pandoc')
    await expect(resolvePandocCommand()).resolves.toEqual({ command })
  })

  it('reports an unusable explicit override even when a bundled copy exists', async() => {
    setupBundledPandoc()
    vi.stubEnv('MARKTEXT_PANDOC', path.join(temporary, 'missing.exe'))
    const { resolvePandocCommand } = await import('main_renderer/utils/pandoc')
    await expect(resolvePandocCommand()).resolves.toEqual({ command: null })
  })

  it('finds system Pandoc when the resources path is unavailable', async() => {
    Reflect.deleteProperty(process, 'resourcesPath')
    const command = setupSystemPandoc()
    const { resolvePandocCommand } = await import('main_renderer/utils/pandoc')
    await expect(resolvePandocCommand()).resolves.toEqual({ command })
  })

  it('enables conversion by default only when the bundle exists and respects a saved opt-out', async() => {
    setupSystemPandoc()
    const { PreferenceFile } = await import('main_renderer/preferences/preferenceFile')
    expect(new PreferenceFile(temporary).get().showPandocConvert).toBe(false)

    setupBundledPandoc()
    const preferences = new PreferenceFile(temporary)
    expect(preferences.get().showPandocConvert).toBe(true)
    expect(preferences.update({ showPandocConvert: false }).status).toBe('persisted')
    expect(new PreferenceFile(temporary).get().showPandocConvert).toBe(false)
  })
})
