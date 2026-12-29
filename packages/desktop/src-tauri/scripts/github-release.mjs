// GitHub never receives the private signing key. A draft is publishable only
// after validating the signed commit and the hashes reported by GitHub.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { repository, validateReleaseVersion, verifyAssets, verifyFeed } from './release.mjs'

export const digest = data => 'sha256:' + createHash('sha256').update(data).digest('hex')

export function github (token) {
  assert(token, 'GitHub authentication is required')
  return async (path, { method = 'GET', json, upload, binary = false, optional = false } = {}) => {
    const endpoint = upload ? 'https://uploads.github.com' : 'https://api.github.com'
    const url = endpoint + '/repos/' + repository + path
    const headers = {
      Authorization: 'Bearer ' + token,
      Accept: binary ? 'application/octet-stream' : 'application/vnd.github+json',
      'User-Agent': 'mdRE-Windows-release'
    }
    if (upload) headers['Content-Type'] = 'application/octet-stream'
    if (json) headers['Content-Type'] = 'application/json'
    const signal = AbortSignal.timeout(upload ? 900000 : 60000)
    let res = await fetch(url, {
      method, headers, body: upload || JSON.stringify(json), signal, redirect: 'manual'
    })
    if (binary && res.status === 302) {
      const target = new URL(res.headers.get('location'))
      assert(target.protocol === 'https:' && target.hostname.endsWith('.githubusercontent.com'))
      // No Authorization header on the expiring cross-origin download.
      res = await fetch(target, { signal, redirect: 'error' })
    }
    if (optional && res.status === 404) return null
    if (!res.ok) throw new Error(method + ' ' + path + ' returned HTTP ' + res.status)
    if (binary) return Buffer.from(await res.arrayBuffer())
    return res.status === 204 ? null : res.json()
  }
}

export function checkVersion (tag, latest) {
  assert.equal(tag[0], 'v')
  validateReleaseVersion(tag.slice(1))
  if (latest) {
    const previous = latest.tag_name
    assert.equal(previous[0], 'v')
    validateReleaseVersion(previous.slice(1))
    const parts = s => s.slice(1).split('.').map(Number)
    const old = parts(previous)
    const delta = parts(tag).map((n, i) => n - old[i]).find(d => d !== 0)
    assert(delta > 0, 'Latest must advance to a newer version')
  }
}

export async function checkTarget (api, tag, commit) {
  assert.match(commit, /^[a-f0-9]{40}$/)
  checkVersion(tag, await api('/releases/latest', { optional: true }))
  assert.equal((await api('/branches/main')).commit.sha, commit, 'Release must match main')
  const ref = await api('/git/ref/tags/' + tag, { optional: true })
  if (ref) assert.equal(ref.object.sha, commit, 'Refusing to move an existing tag')
}

export function checkDraft (draft, tag, commit) {
  assert.equal(draft.draft, true, 'Never edit a published release')
  assert.equal(draft.prerelease, false)
  assert.equal(draft.tag_name, tag)
  assert.equal(draft.target_commitish, commit)
  assert(Number.isSafeInteger(draft.id) && draft.id > 0)
}

export async function verifyDraft (api, id, tag, commit, publicKey) {
  const draft = await api('/releases/' + id)
  checkDraft(draft, tag, commit)
  assert.equal(draft.id, id)
  const assets = await api('/releases/' + id + '/assets?per_page=100')
  assert(assets.every(a => a.state === 'uploaded'))
  const feed = assets.find(a => a.name === 'latest.json')
  assert(feed && feed.size > 0 && feed.size <= 256 * 1024, 'Missing or invalid latest.json')
  const bytes = await api('/releases/assets/' + feed.id, { binary: true })
  assert.equal(bytes.length, feed.size)
  assert.equal(digest(bytes), feed.digest)
  const info = verifyFeed(JSON.parse(bytes), tag.slice(1), commit, publicKey)
  verifyAssets(info, assets)
  return info
}

async function finalize () {
  const { GITHUB_REPOSITORY, GITHUB_REF, GITHUB_SHA, GITHUB_TOKEN, RELEASE_ID, RELEASE_TAG } = process.env
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  assert.equal(GITHUB_REPOSITORY, repository)
  assert.equal(GITHUB_REF, 'refs/heads/main')
  assert.match(RELEASE_ID, /^[1-9]\d*$/)
  const id = Number(RELEASE_ID)
  const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url))).version
  assert.equal(RELEASE_TAG, 'v' + version)
  const api = github(GITHUB_TOKEN)
  await checkTarget(api, RELEASE_TAG, GITHUB_SHA)
  const info = await verifyDraft(api, id, RELEASE_TAG, GITHUB_SHA)
  console.log('Verified', RELEASE_TAG, GITHUB_SHA, info.sha256, info.portableSha256)
  const release = await api('/releases/' + id, {
    method: 'PATCH',
    json: { draft: false, prerelease: false, make_latest: 'true', tag_name: RELEASE_TAG, target_commitish: GITHUB_SHA }
  })
  assert.equal(release.draft, false)
  assert.equal(release.tag_name, RELEASE_TAG)
  verifyAssets(info, release.assets)
  console.log(release.html_url)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await finalize()
