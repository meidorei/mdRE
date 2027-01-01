// Each release edits generated files in a separate profile, reversing the
// order each round. Never include document text or local paths in the report.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Page } from 'playwright'
import { benchmarkDirectory } from './benchPaths'
import { showBenchmarkTabs } from './editor'
import { emulatedRatio, markWindowsProfile, startPortable } from './webview'

export const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
export const paragraphs = '.editor-component .mu-paragraph-content'

type Sample = { size: number; [key: string]: number | string }

export const compareMyRE = async(
  suite: 'keys' | 'views' | 'paste' | 'nested' | 'history' | 'replace',
  exercise: (page: Page, directory: string, size: 1000 | 10000, useVariant: boolean) => Promise<Sample[]>
) => {
  const args = process.argv.slice(2)
  const nested = args.at(-1) === '--nested-html' ? 'nested-html' : 'nested'
  const paste = args.at(-1) === '--batch-dom' ? 'batch-dom' : args.at(-1) === '--batch' ? 'batch' : 'phases'
  const variant = { keys: 'arrows', views: 'sections', paste, nested, history: '', replace: '' }[suite]
  const useVariant = !!variant && args.at(-1) === `--${variant}`
  if (useVariant) args.pop()
  const scenario = useVariant ? variant : suite
  const [output, before, after, count = '6', ...extra] = args
  const rounds = Number(count)
  assert(output && before && after && !extra.length && Number.isSafeInteger(rounds) && rounds > 0,
    'Expected an external directory, two executables and optional rounds' + (variant ? ' and optional --' + variant : ''))
  const rowsPerSize = suite === 'views' ? 1 : 2
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(output) && (isAbsolute(local) || local.startsWith('..' + sep)))
  assert(isAbsolute(before) && isAbsolute(after))
  const programs = { before, after }
  const hashes = { before: sha256(before), after: sha256(after) }
  assert.notEqual(hashes.before, hashes.after, 'Choose two different programs')
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, `myre-${scenario}-`))
  console.log(root, hashes)
  writeFileSync(join(root, 'programs.json'), JSON.stringify(hashes, null, 2))
  const samples = []
  for (let round = 0; round < rounds; round++) {
    const order: (keyof typeof programs)[] = round % 2 ? ['after', 'before'] : ['before', 'after']
    for (const edition of order) {
      const directory = benchmarkDirectory(root, edition === 'after', round, rounds)
      const profile = join(directory, 'profile')
      mkdirSync(profile, { recursive: true })
      markWindowsProfile(profile)
      writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
        language: 'zh-CN', autoSave: false, openFilesInNewWindow: false, startUpAction: 'restoreAll'
      }))
      const host = await startPortable(programs[edition], 'tauri', profile)
      const { page } = host
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      try {
        const viewport = () => page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])
        const initial = await viewport()
        const screen = await page.context().newCDPSession(page)
        await screen.send('Emulation.setDeviceMetricsOverride', {
          width: 1200, height: 800, deviceScaleFactor: 1, mobile: false
        })
        await showBenchmarkTabs(page)
        const display = await viewport()
        assert.deepEqual(display, [1200, 800, emulatedRatio(initial[2], 1)])
        for (const size of [1000, 10000] as const) {
          const rows = await exercise(page, directory, size, useVariant)
          assert.equal(rows.length, rowsPerSize)
          assert.deepEqual(errors, [])
          assert.deepEqual(await viewport(), display)
          for (const row of rows) {
            assert.equal(row.size, size)
            samples.push({ round, edition, initial, display, ...row })
            console.log(round, edition, row)
          }
          writeFileSync(join(root, 'measurements.json'), JSON.stringify({ hashes, rounds, samples }))
        }
      } catch (error) {
        // A forced shutdown must not hide the failed check or its input.
        await host.close().catch(closeError => {
          throw new AggregateError([error, closeError], 'Measurement and window shutdown both failed')
        })
        throw error
      }
      await host.close()
      assert.deepEqual(errors, [])
    }
  }
  assert.equal(samples.length, 4 * rowsPerSize * rounds)
  console.log('PASS', samples.length, 'verified', scenario, 'samples')
}
