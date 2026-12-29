// Extract the two local archives into separate fresh directories. Never run
// the installer or the uninstaller. Compare the payload against the staged
// manifest, not just each archive's internal CRCs.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync
} from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const data of createReadStream(file)) hash.update(data)
  return hash.digest('hex')
}

async function main(): Promise<void> {
  const [output, zip] = process.argv.slice(2)
  const outside = relative(resolve('../..'), output)
  assert(isAbsolute(output) && (outside.startsWith('..') || isAbsolute(outside)))
  assert(isAbsolute(zip), 'Supply the absolute path to 7z.exe')
  const dist = resolve(process.env.MDRE_TAURI_DIST || '../../dist')
  const stage = join(dist, 'mdRE-Tauri-win-x64')
  const manifest = 'resources/mdre-package.json'
  const { version, arch, files } = JSON.parse(readFileSync(join(stage, manifest), 'utf8'))
  assert.equal(version, JSON.parse(readFileSync('package.json', 'utf8')).version)
  assert.equal(arch, 'x64')
  const required: Record<string, string> = { ...files, [manifest]: await digest(join(stage, manifest)) }
  for (const path of ['mdre.exe', 'WebView2Loader.dll', 'resources/rg.exe',
    'resources/dictionaries/sources.json', 'resources/docs/user/README.md']) assert(path in required)
  const expected = Object.keys(required).sort()
  const converter = /(^|\/)pandoc(?:\.exe|\/|$)/i
  assert(!expected.some(file => converter.test(file)), 'Packaged an external converter')
  assert(!readdirSync(join(stage, 'resources')).some(file => converter.test(file)))
  assert(!expected.some(file => /(?:\.\.|:|^\/|\\|user-data|preferences\.json|app\.asar|tauri-tests)/i.test(file)))
  for (const file of expected) {
    assert.equal(await digest(join(stage, file)), required[file], 'Unverified stage file ' + file)
  }

  mkdirSync(output, { recursive: true })
  const workspace = mkdtempSync(join(output, 'archives-'))
  const checks: Record<string, unknown> = {}
  console.log(workspace)
  for (const [edition, suffix] of [['zip', 'portable.zip'], ['nsis', 'setup.exe']]) {
    const path = join(dist, 'mdRE-Tauri-' + version + '-win-x64-' + suffix)
    const directory = join(workspace, edition)
    const run = (cmd: string, ...args: string[]) => execFileSync(zip, [cmd, path, '-bso0', '-bsp0', ...args], {
      windowsHide: true, stdio: 'inherit'
    })
    run('t')
    run('x', '-o' + directory, '-aos')
    const actual = readdirSync(directory, { recursive: true, encoding: 'utf8' })
      .filter(file => statSync(join(directory, file)).isFile()).map(file => file.replaceAll('\\', '/')).sort()
    const extra = edition === 'zip' ? [] : [
      '$PLUGINSDIR/modern-wizard.bmp', '$PLUGINSDIR/nsDialogs.dll', '$PLUGINSDIR/System.dll', 'Uninstall mdRE.exe'
    ]
    assert.deepEqual(actual, [...expected, ...extra].sort())
    for (const file of expected) {
      assert.equal(await digest(join(directory, file)), required[file], 'Invalid ' + edition + ' payload ' + file)
    }
    const check = { name: path, bytes: statSync(path).size, sha256: await digest(path), itemsVerified: expected.length, extra }
    console.log(JSON.stringify(check))
    checks[edition] = check
  }
  writeFileSync(join(workspace, 'verified.json'), JSON.stringify(checks, null, 2), { flag: 'wx' })
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
