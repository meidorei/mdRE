// Release signing is local. No private key, token or GitHub credentials enter the build tree.
import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const native = fileURLToPath(new URL('..', import.meta.url))
const publicPath = join(native, 'update-public.key')
const hash = data => createHash('sha256').update(data).digest('hex')
const publicBytes = key => {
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

export function signedFeed (key, version, setup, manifest) {
  validateReleaseVersion(version)
  if (!setup.length || setup.length > 256 * 1024 * 1024) throw new Error('Invalid setup size')
  const pkg = JSON.parse(manifest)
  if (pkg.version !== version || pkg.arch !== 'x64') throw new Error('Package mismatch')
  const payload = JSON.stringify({
    repo: 'meidorei/mdRE',
    arch: 'x64',
    version,
    size: setup.length,
    sha256: hash(setup),
    packageHash: hash(manifest)
  })
  const bytes = Buffer.from(payload)
  const signature = sign('sha256', bytes, { key, dsaEncoding: 'ieee-p1363' })
  if (signature.length !== 64 || !verify('sha256', bytes, {
    key: createPublicKey(key), dsaEncoding: 'ieee-p1363'
  }, signature)) throw new Error('Signature self-check failed')
  return { payload, signature: signature.toString('base64') }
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
