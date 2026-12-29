// Use the existing Windows GNU compilers. Only the explicit fetch command goes online.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('..', import.meta.url))
const root = resolve(project, '../../..')
const tools = resolve(process.env.MDRE_TAURI_TOOLS || join(root, 'temp/tauri-tools'))
const work = resolve(process.env.MDRE_GPUI_WORK || join(root, 'temp/gpui-tools'))
const cargoHome = join(work, 'cargo-home')
const target = join(work, 'target')
const tmp = join(work, 'tmp')
const rust = join(tools, 'rust/bin')
const mingw = join(tools, 'mingw64/bin')
const cargo = join(rust, 'cargo.exe')
const triple = 'x86_64-pc-windows-gnu'
const [command = 'build', ...args] = process.argv.slice(2)
const profile = args.includes('--release') ? 'release' : 'debug'
if (process.platform !== 'win32' || !existsSync(cargo) || !existsSync(join(mingw, 'gcc.exe'))) {
  throw new Error('Expected the prepared Windows GNU toolchain under MDRE_TAURI_TOOLS')
}
if (!['build', 'test', 'clippy', 'fetch'].includes(command) ||
    args.length > 1 || args.some(arg => arg !== '--release' || command === 'fetch')) {
  throw new Error('Usage: node scripts/windows.mjs [build|test|clippy] [--release] or fetch')
}

mkdirSync(tmp, { recursive: true })
const env = {
  ...process.env,
  MDRE_NODE: process.execPath,
  CARGO_HOME: cargoHome,
  CARGO_TARGET_DIR: target,
  CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || '1',
  CARGO_NET_OFFLINE: String(command !== 'fetch'),
  PATH: [rust, mingw, process.env.PATH].join(delimiter),
  TEMP: tmp,
  TMP: tmp,
  TMPDIR: tmp
}
function run (exe, argv, cwd = project, capture = false) {
  const result = spawnSync(exe, argv, {
    cwd,
    env,
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit'
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
  return result.stdout
}

function shadersReady (directory) {
  const files = readdirSync(directory).filter(name => name.endsWith('.cso'))
  return files.length === 16 && files.every(name => {
    const data = readFileSync(join(directory, name))
    // The DXBC header gives the complete container length at byte 24.
    return data.length >= 32 && data.toString('ascii', 0, 4) === 'DXBC' &&
      data.readUInt32LE(24) === data.length
  })
}

if (command === 'fetch') {
  const source = process.env.MDRE_TAURI_CARGO_HOME || join(tools, 'cargo-home')
  for (const name of ['index', 'cache']) {
    const from = join(source, 'registry', name)
    const to = join(cargoHome, 'registry', name)
    if (!existsSync(to) && existsSync(from)) cpSync(from, to, { recursive: true })
  }
  run(cargo, ['fetch', '--locked', '--target', triple])
} else {
  const metadata = JSON.parse(run(cargo, [
    'metadata', '--format-version', '1', '--locked', '--offline', '--filter-platform', triple
  ], project, true))
  const renderer = metadata.packages.find(pkg => pkg.name === 'gpui_renderer_d3d11')
  if (renderer?.version !== '0.3.0') throw new Error('Recheck D3D11 shader targets for this GPUI version')
  const hlsl = join(dirname(renderer.manifest_path), 'src/shaders.hlsl')
  const source = join(project, 'scripts/shaders.c')
  const key = createHash('sha256').update(readFileSync(hlsl)).update(readFileSync(source)).digest('hex')
  const shaders = join(work, 'shaders', profile, key.slice(0, 16))
  mkdirSync(shaders, { recursive: true })
  if (!shadersReady(shaders)) {
    const compiler = join(target, 'mdre-shaders.exe')
    mkdirSync(target, { recursive: true })
    run(join(mingw, 'gcc.exe'), [
      '-std=c11', '-O2', '-Wall', '-Wextra', '-Werror', '-municode', source, '-o', compiler, '-ld3dcompiler_47'
    ])
    run(compiler, [hlsl, profile], shaders)
    if (!shadersReady(shaders)) throw new Error('Incomplete GPUI D3D11 shader output')
  }
  env.GPUI_SHADERS_DIR = shaders
  const extra = command === 'clippy' ? ['--all-targets', '--', '-D', 'warnings'] : []
  run(cargo, [command, '--locked', '--offline', '--target', triple, ...args, ...extra])
  if (command === 'build') console.log(join(target, triple, profile, 'mdre-gpui.exe'))
}
