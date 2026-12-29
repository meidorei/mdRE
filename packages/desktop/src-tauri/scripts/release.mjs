// Release signing is local. No private key, token or GitHub credentials enter the build tree.
import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const native = fileURLToPath(new URL('..', import.meta.url))
const publicPath = join(native, 'update-public.key')
const hash = data => createHash('sha256').update(data).digest('hex')
export const publicBytes = key => {
  const { x, y } = createPublicKey(key).export({ format: 'jwk' })
  return Buffer.concat([Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64')
}

// Only pipe the key material. Never put it on a command line or in an environment variable.
function dpapi (input, protect) {
  const ps = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$out = [Security.Cryptography.ProtectedData]::' + (protect ? 'Protect' : 'Unprotect') +
      '($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Write([Convert]::ToBase64String($out))'
  ].join('\n')
  try {
    const data = execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command', script], {
      input: input.toString('base64'), encoding: 'utf8', windowsHide: true, stdio: 'pipe'
    })
    return Buffer.from(data, 'base64')
  } catch {
    throw new Error('Windows DPAPI failed. Use the signing account on the original computer.')
  }
}

function externalKey (path) {
  if (!path || !isAbsolute(path)) throw new Error('Specify an absolute, private path outside this repository')
  const sub = relative(resolve(native, '../../..'), path)
  if (!isAbsolute(sub) && !sub.startsWith('..\\')) throw new Error('Signing key must stay outside the repository')
  return path
}

export function releaseKey () {
  const encrypted = readFileSync(externalKey(process.env.MDRE_SIGNING_KEY))
  const der = dpapi(encrypted, false)
  try {
    const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
    if (publicBytes(key) !== readFileSync(publicPath, 'utf8').trim()) throw new Error('Signing key mismatch')
    return key
  } finally {
    der.fill(0)
  }
}

export function validateReleaseVersion (version) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
    version.split('.').some(n => Number(n) > 65535)) throw new Error('Use a stable X.Y.Z release')
}

export const repository = 'meidorei/mdRE'
export const assetNames = version => {
  validateReleaseVersion(version)
  const prefix = 'mdRE-Tauri-' + version + '-win-x64-'
  return [prefix + 'setup.exe', prefix + 'portable.zip', 'latest.json']
}

export function signedFeed (key, version, setup, manifest, portable, commit) {
  validateReleaseVersion(version)
  if (!setup.length || setup.length > 256 * 1024 * 1024) throw new Error('Invalid setup size')
  if (!portable.length || !/^[0-9a-f]{40}$/.test(commit)) throw new Error('Missing portable package or commit')
  const pkg = JSON.parse(manifest)
  if (pkg.version !== version || pkg.arch !== 'x64') throw new Error('Package mismatch')
  const payload = JSON.stringify({
    repo: repository,
    arch: 'x64',
    version,
    size: setup.length,
    sha256: hash(setup),
    packageHash: hash(manifest),
    portableSize: portable.length,
    portableSha256: hash(portable),
    commit
  })
  const bytes = Buffer.from(payload)
  const signature = sign('sha256', bytes, { key, dsaEncoding: 'ieee-p1363' })
  if (signature.length !== 64 || !verify('sha256', bytes, {
    key: createPublicKey(key), dsaEncoding: 'ieee-p1363'
  }, signature)) throw new Error('Signature self-check failed')
  return { payload, signature: signature.toString('base64') }
}

// Verify the exact UTF-8 bytes consumed by Windows, including the commit and
// both downloads. This check needs only the public key and also runs on GitHub.
export function verifyFeed (envelope, version, commit, publicKey = readFileSync(publicPath, 'utf8').trim()) {
  validateReleaseVersion(version)
  const raw = Buffer.from(publicKey, 'base64')
  const signature = Buffer.from(envelope.signature, 'base64')
  if (raw.length !== 64 || signature.length !== 64 || typeof envelope.payload !== 'string') {
    throw new Error('Invalid key or signature')
  }
  const key = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: raw.subarray(0, 32).toString('base64url'),
      y: raw.subarray(32).toString('base64url')
    },
    format: 'jwk'
  })
  if (!verify('sha256', Buffer.from(envelope.payload), { key, dsaEncoding: 'ieee-p1363' }, signature)) {
    throw new Error('Invalid release signature')
  }
  const info = JSON.parse(envelope.payload)
  if (info.repo !== repository || info.arch !== 'x64' || info.version !== version ||
    !/^[0-9a-f]{40}$/.test(commit) || info.commit !== commit ||
    ![info.sha256, info.portableSha256, info.packageHash].every(s => /^[0-9a-f]{64}$/.test(s)) ||
    ![info.size, info.portableSize].every(s => Number.isSafeInteger(s) && s > 0) ||
    info.size > 256 * 1024 * 1024) throw new Error('Release metadata mismatch')
  return info
}

export function verifyAssets (info, assets) {
  const names = assetNames(info.version)
  if (assets.length !== names.length || !names.every(name => assets.some(a => a.name === name))) {
    throw new Error('Expected exactly the installer, portable ZIP and latest.json')
  }
  for (const [name, size, sha] of [
    [names[0], info.size, info.sha256], [names[1], info.portableSize, info.portableSha256]
  ]) {
    const asset = assets.find(a => a.name === name)
    if (asset.size !== size || asset.digest !== 'sha256:' + sha) throw new Error('Invalid download: ' + name)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== 'init') throw new Error('Usage: node release.mjs init <absolute-private-key-path>')
  const path = externalKey(process.argv[3])
  if (existsSync(path) || readFileSync(publicPath, 'utf8').trim()) throw new Error('Refusing to replace an existing key')
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const der = privateKey.export({ format: 'der', type: 'pkcs8' })
  const encrypted = dpapi(der, true)
  if (!dpapi(encrypted, false).equals(der)) throw new Error('DPAPI self-check failed')
  der.fill(0)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, encrypted, { flag: 'wx' })
  writeFileSync(publicPath, publicBytes(privateKey) + '\n')
  console.log('Public key written to', publicPath)
}
