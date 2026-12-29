import { strict as assert } from 'node:assert'
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import { test } from 'node:test'
import { checkTarget, checkVersion, digest, verifyDraft } from './github-release.mjs'
import { assetNames, publicBytes, signedFeed, verifyAssets, verifyFeed } from './release.mjs'

// All keys here are ephemeral. Never read the developer's signing files.
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const setup = Buffer.from('fixture setup')
const portable = Buffer.from('fixture zip')
const commit = 'a'.repeat(40)
const publicData = publicBytes(privateKey)
const manifest = Buffer.from(JSON.stringify({ version: '1.2.3', arch: 'x64' }))
const sign = (version, installer = setup, pkg = manifest) =>
  signedFeed(privateKey, version, installer, pkg, portable, commit)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

test('signs the precise manifest bytes and binds both the installer and extracted payload', () => {
  const { payload, signature } = sign('1.2.3')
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
    packageHash: hash(manifest),
    portableSize: portable.length,
    portableSha256: hash(portable),
    commit
  })
})

test('rejects development versions, invalid Windows versions and mismatched packages', () => {
  for (const version of ['1.2.3-dev', '01.2.3', '0.0.65536', 'v1.2.3', '1.2.4']) {
    assert.throws(() => sign(version))
  }
  assert.throws(() => sign('1.2.3', Buffer.alloc(0)))
  assert.throws(() => sign('1.2.3', setup, '{"arch":"arm64","version":"1.2.3"}'))
  assert.throws(() => signedFeed(privateKey, '1.2.3', setup, manifest, portable, 'main'))
})

test('rejects a retagged build, wrong key or changes to a signed envelope', () => {
  const feed = sign('1.2.3')
  const wrong = publicBytes(generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey)
  assert.throws(() => verifyFeed(feed, '1.2.4', commit, publicData))
  assert.throws(() => verifyFeed(feed, '1.2.3', 'b'.repeat(40), publicData))
  assert.throws(() => verifyFeed(feed, '1.2.3', commit, wrong))
  assert.throws(() => verifyFeed({ ...feed, payload: feed.payload + ' ' }, '1.2.3', commit, publicData))
})

test('requires exactly three assets and the original bytes for both packages', () => {
  const info = verifyFeed(sign('1.2.3'), '1.2.3', commit, publicData)
  const assets = assetNames(info.version).map((name, i) => {
    const file = [setup, portable, manifest][i]
    return { name, size: file.length, digest: 'sha256:' + hash(file) }
  })
  verifyAssets(info, assets)
  assert.throws(() => verifyAssets(info, assets.slice(0, 2)))
  assert.throws(() => verifyAssets(info, [...assets, assets[1]]))
  for (const i of [0, 1]) {
    assert.throws(() => verifyAssets(info, assets.with(i, { ...assets[i], size: 0 })))
    assert.throws(() => verifyAssets(info, assets.with(i, { ...assets[i], digest: 'sha256:' + hash(manifest) })))
  }
})

test('publishes only a newer stable version from main without moving a tag', async () => {
  const tag = 'v1.10.0'
  checkVersion(tag, null)
  checkVersion(tag, { tag_name: 'v1.9.9' })
  for (const version of [tag, 'v1.10.1', 'v2.0.0']) {
    assert.throws(() => checkVersion(tag, { tag_name: version }))
  }
  assert.throws(() => checkVersion('v1.0.0-dev', null))
  const data = { '/branches/main': { commit: { sha: commit } } }
  const api = async path => data[path] || null
  await checkTarget(api, tag, commit)
  await assert.rejects(checkTarget(api, tag, 'b'.repeat(40)))
  data['/git/ref/tags/' + tag] = { object: { sha: 'c'.repeat(40) } }
  await assert.rejects(checkTarget(api, tag, commit))
})

test('GitHub verifier refuses public releases, incomplete uploads and changed assets', async () => {
  const tag = 'v1.2.3'
  const feed = Buffer.from(JSON.stringify(sign('1.2.3')))
  const draft = { id: 11, tag_name: tag, target_commitish: commit, draft: true, prerelease: false }
  const assets = assetNames('1.2.3').map((name, id) => {
    const bytes = [setup, portable, feed][id]
    return { id, name, state: 'uploaded', size: bytes.length, digest: digest(bytes) }
  })
  const responses = { '/releases/11': draft, '/releases/11/assets?per_page=100': assets, '/releases/assets/2': feed }
  const check = () => verifyDraft(async path => responses[path], 11, tag, commit, publicData)
  assert.equal((await check()).commit, commit)
  draft.draft = false
  await assert.rejects(check)
  draft.draft = true
  assets[0].state = 'starter'
  await assert.rejects(check)
  assets[0].state = 'uploaded'
  assets[1].digest = digest(setup)
  await assert.rejects(check)
})
