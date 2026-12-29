import { strict as assert } from 'node:assert'
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import { test } from 'node:test'
import { signedFeed } from './release.mjs'

// All keys here are ephemeral. Never read the developer's signing files.
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const setup = Buffer.from('fixture setup')
const manifest = Buffer.from(JSON.stringify({ version: '1.2.3', arch: 'x64' }))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

test('signs the precise manifest bytes and binds both the installer and extracted payload', () => {
  const { payload, signature } = signedFeed(privateKey, '1.2.3', setup, manifest)
  const valid = text => verify('sha256', Buffer.from(text), {
    key: publicKey, dsaEncoding: 'ieee-p1363'
  }, Buffer.from(signature, 'base64'))
  assert.ok(valid(payload))
  assert.ok(!valid(payload.replace('1.2.3', '9.9.9')))
  assert.deepEqual(JSON.parse(payload), {
    repo: 'meidorei/mdRE',
    arch: 'x64',
    version: '1.2.3',
    size: setup.length,
    sha256: hash(setup),
    packageHash: hash(manifest)
  })
})

test('rejects development versions, invalid Windows versions and mismatched packages', () => {
  for (const version of ['1.2.3-dev', '01.2.3', '0.0.65536', 'v1.2.3', '1.2.4']) {
    assert.throws(() => signedFeed(privateKey, version, setup, manifest))
  }
  assert.throws(() => signedFeed(privateKey, '1.2.3', Buffer.alloc(0), manifest))
  assert.throws(() => signedFeed(privateKey, '1.2.3', setup, '{"arch":"arm64","version":"1.2.3"}'))
})
