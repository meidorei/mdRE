// Run on the Windows signing machine. No package installation, credential
// logging or implicit git push. Public release is a separate GitHub job.
import { strict as assert } from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetNames, repository, verifyAssets, verifyFeed } from './release.mjs'
import { checkDraft, checkTarget, digest, github, verifyDraft } from './github-release.mjs'

const scripts = dirname(fileURLToPath(import.meta.url))
const native = dirname(scripts)
const desktop = dirname(native)
const root = resolve(desktop, '../..')
const [tag, option, ...extra] = process.argv.slice(2)
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const { version } = read(join(desktop, 'package.json'))
assert.equal(process.platform, 'win32')
assert.equal(version, read(join(root, 'package.json')).version)
assert.equal(tag, 'v' + version, 'Specify the exact version tag, e.g. v0.24.0')
assert(!extra.length && [undefined, '--prepare', '--publish-prepared'].includes(option))
const names = assetNames(version)
const dist = resolve(process.env.MDRE_TAURI_DIST || join(root, 'dist/releases', tag))
const tools = resolve(process.env.MDRE_TAURI_TOOLS || join(root, 'temp/tauri-tools'))
const zip = process.env.MDRE_7Z
assert(zip && isAbsolute(zip) && existsSync(zip), 'Set MDRE_7Z to the existing 7z.exe')
const env = {
  ...process.env,
  MDRE_TAURI_DIST: dist,
  MDRE_TEST_DISABLE_SHELL_HISTORY: '1',
  CARGO_HOME: process.env.MDRE_TAURI_CARGO_HOME || join(tools, 'cargo-home'),
  CARGO_TARGET_DIR: process.env.MDRE_TAURI_TARGET || join(tools, 'target'),
  CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || '1',
  CARGO_NET_OFFLINE: 'true',
  PATH: [join(tools, 'rust/bin'), join(tools, 'mingw64/bin'), process.env.PATH].join(delimiter)
}
const run = (cmd, args, cwd = desktop, capture = false) => execFileSync(cmd, args, {
  cwd, env, windowsHide: true, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit'
})
const git = (...args) => run('git', args, root, true).trim()
function cleanCommit () {
  assert.equal(git('branch', '--show-current'), 'main')
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '', 'Commit the release changes first')
  return git('rev-parse', 'HEAD')
}
const commit = cleanCommit()
const stage = join(dist, 'mdRE-Tauri-win-x64')
const files = () => names.map(name => {
  const data = readFileSync(join(dist, name))
  return { name, size: data.length, digest: digest(data) }
})

function verifyLocal () {
  const feed = read(join(dist, 'latest.json'))
  const info = verifyFeed(feed, version, commit)
  const manifest = readFileSync(join(stage, 'resources/mdre-package.json'))
  assert.equal(digest(manifest), 'sha256:' + info.packageHash)
  const assets = files()
  verifyAssets(info, assets)
  return assets
}

function validate () {
  run(process.execPath, ['--test', join(scripts, 'release.test.mjs')])
  run(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'test/unit/specs/updates.spec.ts'])
  if (option !== '--publish-prepared') {
    assert(!names.some(name => existsSync(join(dist, name))), 'Use a new MDRE_TAURI_DIST or --publish-prepared')
    run(process.execPath, [join(scripts, 'windows.mjs'), '--signed'])
  }
  const assets = verifyLocal()
  run(join(tools, 'rust/bin/cargo.exe'), ['test', '--locked', '--offline', '--bin', 'mdre', 'updates::'], native)
  const outside = relative(root, tmpdir())
  assert(isAbsolute(outside) || outside.startsWith('..\\'), 'Set TEMP to a directory outside the repository')
  const results = mkdtempSync(join(tmpdir(), 'mdre-verify-'))
  const parity = (test, ...args) => run(process.execPath, [
    'node_modules/tsx/dist/cli.mjs', 'test/parity/' + test + '.ts', results, ...args
  ])
  parity('package', zip)
  parity('updates', join(stage, 'mdre.exe'), '--signed')
  assert.equal(cleanCommit(), commit)
  assert.deepEqual(verifyLocal(), assets)
  rmSync(results, { recursive: true, maxRetries: 5, retryDelay: 500 })
  return assets
}

// Request credentials only after validation. Never pass the token on a command
// line, to a build subprocess, or to a URL supplied by the server.
function credentials () {
  const result = spawnSync('git', ['-c', 'credential.interactive=false', 'credential', 'fill'], {
    cwd: root,
    windowsHide: true,
    encoding: 'utf8',
    input: 'protocol=https\nhost=github.com\npath=' + repository + '.git\n\n',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
  })
  if (result.status === 0) return result.stdout.match(/^password=([^\r\n]+)/m)?.[1]
}

function notes (assets) {
  const highlights = read(join(desktop, 'static/locales/zh-CN.json')).updates.highlights
  const url = 'https://github.com/' + repository + '/releases/download/' + tag + '/'
  return [
    '## Windows x64', highlights,
    '- [安装版 EXE](' + url + names[0] + ') · 退出旧版后运行，按当前用户安装。\n' +
    '- [便携版 ZIP](' + url + names[1] + ') · 完整解压到新目录，运行 mdre.exe。',
    '运行需要 WebView2。旧版若只显示“前往发行页”，请先手动升级一次。' +
    '便携用户请保留原有文档和资料目录。[资料迁移说明](https://github.com/' + repository +
    '/blob/' + tag + '/docs/user/APPLICATION_DATA_DIRECTORY.md)',
    'latest.json 供应用验证更新。更新清单使用 mdRE 签名，安装包未做 Windows Authenticode 签名。',
    '## SHA-256',
    assets.slice(0, 2).map(a => '    ' + a.digest.slice(7) + '  ' + a.name).join('\n')
  ].join('\n\n')
}

async function publish (assets) {
  const api = github(credentials())
  await checkTarget(api, tag, commit)
  assert.equal((await api('/actions/workflows/windows-release.yml')).state, 'active')
  const releases = await api('/releases?per_page=100')
  const matches = releases.filter(r => r.tag_name === tag)
  assert(matches.length <= 1, 'Duplicate release drafts')
  const body = notes(assets)
  const draft = matches[0] || await api('/releases', {
    method: 'POST',
    json: { tag_name: tag, target_commitish: commit, name: 'mdRE ' + tag, body, draft: true, prerelease: false }
  })
  checkDraft(draft, tag, commit)
  assert.equal(draft.body.replaceAll('\r\n', '\n'), body, 'Existing draft notes differ')
  console.log('Draft', draft.id)
  for (const asset of assets) {
    const existing = draft.assets.find(a => a.name === asset.name)
    if (existing) {
      assert.equal(existing.digest, asset.digest, 'Refusing to replace an existing file')
      continue
    }
    const upload = readFileSync(join(dist, asset.name))
    assert.equal(digest(upload), asset.digest)
    const saved = await api('/releases/' + draft.id + '/assets?name=' + encodeURIComponent(asset.name), {
      method: 'POST', upload
    })
    assert.equal(saved.digest, asset.digest)
    console.log('Uploaded', saved.name, saved.digest)
  }
  await verifyDraft(api, draft.id, tag, commit)
  await checkTarget(api, tag, commit)
  assert.equal(cleanCommit(), commit)
  await api('/actions/workflows/windows-release.yml/dispatches', {
    method: 'POST', json: { ref: 'main', inputs: { tag, release_id: String(draft.id) } }
  })
  console.log('Publication requested: https://github.com/' + repository + '/actions/workflows/windows-release.yml')
}

const assets = validate()
console.log('Verified', tag, commit, dist)
if (option !== '--prepare') await publish(assets)
