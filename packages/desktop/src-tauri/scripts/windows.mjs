// Offline Windows builds. This script never installs a tool or downloads a
// dependency. The x64 ZIP and installer share one verified staging tree.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmdirSync, statSync, unlinkSync, writeFileSync
} from 'node:fs'
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { assetNames, releaseKey, signedFeed, validateReleaseVersion, verifyFeed } from './release.mjs'

const native = fileURLToPath(new URL('..', import.meta.url))
const desktop = dirname(native)
const root = resolve(desktop, '../..')
const tools = resolve(process.env.MDRE_TAURI_TOOLS || join(root, 'temp/tauri-tools'))
const target = resolve(process.env.MDRE_TAURI_TARGET || join(tools, 'target'))
const cargoHome = resolve(process.env.MDRE_TAURI_CARGO_HOME || join(tools, 'cargo-home'))
const temp = resolve(process.env.MDRE_TAURI_TEMP || join(tools, 'tmp'))
const args = process.argv.slice(2)
const arch = 'x64'
const triple = 'x86_64-pc-windows-gnu'
const dist = resolve(process.env.MDRE_TAURI_DIST || join(root, 'dist'))
const output = join(dist, 'mdRE-Tauri-win-' + arch)
const extract = file => JSON.parse(readFileSync(file, 'utf8'))
const { version } = extract(join(desktop, 'package.json'))
const cargo = join(tools, 'rust/bin/cargo.exe')
const env = {
  ...process.env,
  CARGO_HOME: cargoHome,
  CARGO_TARGET_DIR: target,
  CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || '4',
  CARGO_NET_OFFLINE: 'true',
  TEMP: temp,
  TMP: temp,
  PATH: [join(tools, 'rust/bin'), join(tools, 'mingw64/bin'), process.env.PATH].join(delimiter)
}
const run = (exe, argv, cwd = native, capture = false) => execFileSync(exe, argv, {
  cwd, env, windowsHide: true, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: capture ? 'pipe' : 'inherit'
})
const buildUI = config => run(process.execPath, [
  'node_modules/vite/bin/vite.js', 'build', '--config', config
], desktop)
const hash = data => createHash('sha256').update(data).digest('hex')
const pathHash = path => hash(readFileSync(path))
const ensure = (condition, message) => {
  if (!condition) throw new Error(message)
}
ensure(process.platform === 'win32', 'Run this build on Windows')
ensure(!env.TAURI_CONFIG, 'Unset TAURI_CONFIG before building')
ensure(existsSync(cargo) && existsSync(temp), 'Set MDRE_TAURI_TOOLS to a prepared toolchain')
// Keep the test driver and its host-only hooks out of every staging path.
if (args.length === 1 && args[0] === '--parity-tests') {
  if (!existsSync(join(desktop, 'dist/tauri-ui/windows-defaults.json'))) buildUI('tauri.vite.config.ts')
  buildUI('test/parity/driver.vite.config.ts')
  env.TAURI_CONFIG = JSON.stringify({ build: { frontendDist: '../dist/tauri-tests' } })
  run(cargo, ['build', '--locked', '--offline', '--features', 'parity-tests'])
  console.log(join(target, 'debug/mdre.exe'))
  process.exit(0)
}
ensure(args.every(arg => ['--no-installer', '--stage-only', '--no-zip', '--no-ui', '--signed'].includes(arg)), 'Unknown build option')
const signing = args.includes('--signed')
ensure(!signing || args.length === 1, 'Signing requires a full rebuild')
if (signing) validateReleaseVersion(version)
const revision = () => {
  ensure(!run('git', ['status', '--porcelain', '--untracked-files=all'], root, true).trim(),
    'Commit the release sources before signing')
  return run('git', ['rev-parse', 'HEAD'], root, true).trim()
}
const commit = signing && revision()
const key = signing && releaseKey()
const dictionaries = resolve(process.env.MDRE_DICTIONARIES || join(tools, 'downloads/hunspell/dictionaries'))
const source = extract(join(dictionaries, 'sources.json'))
const languages = extract(join(native, 'dictionaries.json'))
ensure(Object.keys(languages).length === 57, 'Unexpected spelling inventory')
for (const stem of Object.values(languages)) {
  for (const suffix of ['aff', 'dic']) ensure(source.files[stem + '.' + suffix], 'Incomplete dictionary ' + stem)
}
const rg = resolve(process.env.MDRE_RIPGREP_WIN_X64_DIR || join(root, 'node_modules/@vscode/ripgrep-win32-x64'))
ensure(extract(join(rg, 'package.json')).name === '@vscode/ripgrep-win32-' + arch, 'Wrong ripgrep architecture')
if (!args.includes('--stage-only')) {
  if (!args.includes('--no-ui')) buildUI('tauri.vite.config.ts')
  run(cargo, ['build', '--release', '--locked', '--offline'])
}
const packages = JSON.parse(run(cargo, [
  'metadata', '--format-version', '1', '--locked', '--offline', '--filter-platform', triple
], native, true)).packages
const loader = packages.find(pkg => pkg.name === 'webview2-com-sys')
ensure(packages.find(pkg => pkg.name === 'mdre')?.version === version, 'Cargo and desktop version mismatch')
const executable = join(target, 'release/mdre.exe')
if (signing) {
  const publicKey = readFileSync(join(native, 'update-public.key'), 'utf8').trim()
  ensure(publicKey && readFileSync(executable).includes(publicKey), 'Built executable lacks the release public key')
}
const machine = file => {
  const pe = readFileSync(file)
  ensure(pe.readUInt16LE(0) === 0x5a4d, 'Invalid executable ' + file)
  const offset = pe.readUInt32LE(0x3c)
  ensure(pe.readUInt32LE(offset) === 0x4550, 'Invalid PE header ' + file)
  return pe.readUInt16LE(offset + 4)
}
const stage = mkdtempSync(join(temp, 'package-' + arch + '-'))
const paths = []
const put = (name, contents) => {
  const path = resolve(stage, name)
  ensure(!isAbsolute(name) && !relative(stage, path).startsWith('..'), 'Bad resource path')
  mkdirSync(dirname(path), { recursive: true })
  if (typeof contents === 'string') copyFileSync(contents, path)
  else writeFileSync(path, contents, { flag: 'wx' })
  paths.push(name)
}
const tree = (src, name) => {
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const path = join(src, entry.name)
    if (entry.isDirectory()) tree(path, name + '/' + entry.name)
    else if (entry.isFile()) put(name + '/' + entry.name, path)
    else throw new Error('Unexpected link ' + path)
  }
}
for (const [name, src] of [
  ['mdre.exe', executable],
  ['WebView2Loader.dll', join(dirname(loader.manifest_path), arch, 'WebView2Loader.dll')],
  ['resources/rg.exe', join(rg, 'bin/rg.exe')]
]) {
  ensure(machine(src) === 0x8664, 'Unexpected architecture ' + src)
  put(name, src)
}
for (const name of ['icon.ico', 'md.ico']) put('resources/icons/' + name, join(desktop, 'build/icons', name))
put('resources/LICENSE.txt', join(root, 'LICENSE'))
tree(join(root, 'docs/user'), 'resources/docs/user')
put('resources/dictionaries/sources.json', join(dictionaries, 'sources.json'))
for (const [name, expected] of Object.entries(source.files)) {
  const compressed = /\.(aff|dic|dic_delta)$/.test(name)
  const file = name + (compressed ? '.gz' : '')
  const blob = readFileSync(join(dictionaries, file))
  const raw = compressed ? gunzipSync(blob) : blob
  const digest = createHash('sha1').update('blob ' + raw.length + '\0').update(raw).digest('hex')
  ensure(digest === expected, 'Dictionary validation failed for ' + name)
  put('resources/dictionaries/' + file, blob)
}
const notices = [
  readFileSync(join(desktop, 'build/THIRD-PARTY-LICENSES.txt'), 'utf8'),
  '@vscode/ripgrep-win32-' + arch, readFileSync(join(rg, 'LICENSE'), 'utf8'),
  'Bundled dictionaries and individual notices: resources/dictionaries (see sources.json).',
  'Rust dependency sources and notices'
]
const texts = new Map()
for (const pkg of packages.filter(p => p.source).sort((a, b) => a.name.localeCompare(b.name))) {
  const dir = dirname(pkg.manifest_path)
  const url = 'https://crates.io/crates/' + pkg.name + '/' + pkg.version
  notices.push([pkg.name, pkg.version, pkg.license || pkg.license_file || '', url].join(' '))
  for (const file of readdirSync(dir).filter(n => /^(licen[cs]e|copying|notice|copyright)([._-]|$)/i.test(n))) {
    const path = join(dir, file)
    if (!statSync(path).isFile()) continue
    const content = readFileSync(path, 'utf8').trim()
    const owners = texts.get(content) || []
    owners.push(pkg.name + ' ' + pkg.version + ' ' + file)
    texts.set(content, owners)
  }
}
for (const [text, owners] of texts) notices.push('\n' + owners.join(', ') + '\n', text)
put('resources/THIRD-PARTY-LICENSES.txt', Buffer.from(notices.join('\n') + '\n'))

// Only replace files created by an earlier run. Never package local profiles
// or remove an existing directory to refresh a build.
const manifest = 'resources/mdre-package.json'
// Never silently mix an older packaged converter into the runnable tree.
ensure(!existsSync(join(output, 'resources/pandoc')),
  'An older package is present. Move that build aside before staging the native version.')
const previous = existsSync(join(output, manifest)) ? extract(join(output, manifest)) : null
const files = Object.fromEntries(paths.sort().map(p => [p, pathHash(join(stage, p))]))
put(manifest, Buffer.from(JSON.stringify({ version, arch, files }, null, 2) + '\n'))
for (const p of paths) {
  const destination = join(output, p)
  if (existsSync(destination) && p !== manifest) {
    const current = pathHash(destination)
    ensure(current === previous?.files?.[p] || current === files[p], 'Existing local file changed: ' + destination)
  }
}
for (const p of paths) {
  const destination = join(output, p)
  mkdirSync(dirname(destination), { recursive: true })
  if (existsSync(destination) && pathHash(destination) === files[p]) continue
  copyFileSync(join(stage, p), destination)
}
console.log(output, paths.length, 'files', pathHash(executable))
const zip = process.env.MDRE_7Z || '7z.exe'
if (!args.includes('--no-zip')) {
  const name = 'mdRE-Tauri-' + version + '-win-' + arch + '-portable.zip'
  const archive = join(temp, name + '.' + process.pid + '.zip')
  ensure(!existsSync(archive), 'Use a fresh archive path')
  run(zip, ['a', '-tzip', '-mx=7', '-bso0', '-bsp0', archive, '.\\*'], stage)
  run(zip, ['t', '-bso0', '-bsp0', archive])
  const path = join(dist, name)
  renameSync(archive, path)
  console.log(path, statSync(path).size, 'bytes', pathHash(path))
}
if (!args.includes('--no-installer')) {
  const compiler = process.env.MDRE_MAKENSIS || join(tools, 'nsis/Bin/makensis.exe')
  const name = 'mdRE-Tauri-' + version + '-win-' + arch + '-setup.exe'
  const archive = join(temp, name + '.' + process.pid + '.exe')
  const list = join(temp, 'mdre-delete-' + process.pid + '.nsh')
  ensure(!existsSync(archive) && !existsSync(list), 'Use fresh installer paths')
  const entries = []
  const directories = new Set()
  let size = 0
  for (const path of paths) {
    ensure(!/["$\r\n*?]/.test(path), 'Unsafe installation path ' + path)
    entries.push('Delete "$INSTDIR\\' + path.replaceAll('/', '\\') + '"')
    size += statSync(join(stage, path)).size
    for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) directories.add(dir)
  }
  for (const dir of [...directories].sort((a, b) => b.length - a.length)) {
    entries.push('RMDir "$INSTDIR\\' + dir.replaceAll('/', '\\') + '"')
  }
  writeFileSync(list, '\ufeff' + entries.join('\r\n') + '\r\n', { flag: 'wx' })
  try {
    run(compiler, [
      '/V2', '/WX', '/INPUTCHARSET', 'UTF8', '/DSTAGE=' + stage, '/DOUTFILE=' + archive,
      '/DVERSION=' + version, '/DPE_VERSION=' + version.split('-')[0] + '.0',
      '/DSIZE_KIB=' + Math.ceil(size / 1024), '/DDELETE_LIST=' + list, join(native, 'scripts/installer.nsi')
    ])
    const listing = run(zip, ['l', '-slt', '-ba', archive], native, true)
    const packaged = new Set(listing.split(/\r?\n/).filter(line => line.startsWith('Path = '))
      .map(line => line.slice(7).replaceAll('\\', '/')))
    ensure(![...packaged].some(path => /(^|\/)pandoc(?:\.exe|\/|$)/i.test(path)), 'Unexpected external converter')
    for (const filename of paths) ensure(packaged.has(filename), 'Missing installer entry ' + filename)
    run(zip, ['t', '-bso0', '-bsp0', archive])
    const path = join(dist, name)
    renameSync(archive, path)
    console.log(path, statSync(path).size, 'bytes', pathHash(path))
    if (key) {
      ensure(revision() === commit, 'Source changed during the build')
      const portable = readFileSync(join(dist, assetNames(version)[1]))
      const feed = signedFeed(key, version, readFileSync(path), readFileSync(join(stage, manifest)), portable, commit)
      verifyFeed(feed, version, commit)
      const latest = join(dist, 'latest.json')
      writeFileSync(latest, JSON.stringify(feed, null, 2) + '\n')
      console.log('Upload setup.exe, portable.zip and', latest, 'to GitHub Release v' + version)
    }
  } finally {
    unlinkSync(list)
  }
}
const folders = new Set([stage])
for (const name of paths) {
  const path = resolve(stage, name)
  ensure(dirname(stage) === temp && !relative(stage, path).startsWith('..'), 'Temporary path escaped stage')
  unlinkSync(path)
  for (let dir = dirname(path); dir !== stage; dir = dirname(dir)) folders.add(dir)
}
for (const dir of [...folders].sort((a, b) => b.length - a.length)) rmdirSync(dir)
