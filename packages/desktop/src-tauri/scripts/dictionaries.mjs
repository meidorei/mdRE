// Explicit preparation step. Building and running the editor never fetches a dictionary.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'

const commit = '7829d0c2864eb4a17d3d28e09160621ed1f76728'
const rootTree = '7df039430b84bfb5304c5445ed401cff5c0edc5a'
const origin = 'https://chromium.googlesource.com/chromium/deps/hunspell_dictionaries/+/' + commit + '/'
const dir = process.argv[2]
const languages = JSON.parse(readFileSync(new URL('../dictionaries.json', import.meta.url), 'utf8'))
const stems = new Set(Object.values(languages))
if (!isAbsolute(dir) || !process.argv.includes('--fetch')) {
  throw new Error('Specify an absolute, dedicated cache directory and --fetch')
}

const sha = (type, data) => createHash('sha1')
  .update(type + ' ' + data.length + '\0').update(data).digest('hex')
const load = async (path, format) => {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await fetch(origin + path + '?format=' + format, {
        signal: AbortSignal.timeout(90000), redirect: 'error'
      })
      if (result.status === 429 && attempt < 4) {
        const seconds = Number(result.headers.get('retry-after')) || 60 * (attempt + 1)
        console.log('Rate limited, retrying', path, 'after', seconds, 's')
        await delay(seconds * 1000)
        continue
      }
      if (!result.ok) throw new Error(path + ' HTTP ' + result.status)
      return await result.text()
    } catch (error) {
      if (attempt >= 3) throw error
      await delay(700 * 2 ** attempt)
    }
  }
}

const manifest = new Map()
const list = async (folder, expected) => {
  const directory = join(dir, expected + '.json')
  const tree = existsSync(directory) ? readFileSync(directory, 'utf8') : (await load(folder, 'JSON')).slice(5)
  const { id, entries } = JSON.parse(tree)
  const body = Buffer.concat(entries.flatMap(entry => [
    Buffer.from(entry.mode.toString(8) + ' ' + entry.name + '\0'), Buffer.from(entry.id, 'hex')
  ]))
  if (id !== expected || sha('tree', body) !== expected) throw new Error('Tree mismatch ' + folder)
  if (!existsSync(directory)) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(directory, tree, { flag: 'wx' })
  }
  for (const entry of entries) {
    const name = entry.name
    if (!/^[A-Za-z0-9_.-]+$/.test(name) || name === '..') throw new Error('Invalid name')
    if (entry.type === 'tree' && ['af_ZA', 'fo_FO'].includes(name)) {
      await list(folder + name + '/', entry.id)
    } else if (entry.type === 'blob') {
      const path = folder + name
      const stem = path.replace(/\.(aff|dic|dic_delta)$/, '')
      if (stems.has(stem) || /^(COPYING|LICENSE|README)/.test(name)) manifest.set(path, entry.id)
    }
  }
}

await list('', rootTree)
for (const stem of stems) {
  if (!manifest.has(stem + '.dic') || !manifest.has(stem + '.aff')) throw new Error('Missing dictionary ' + stem)
}
const cached = join(dir, 'raw')
const bundle = join(dir, 'dictionaries')
const jobs = [...manifest]
const failures = []
let completed = 0
let total = 0
const worker = async () => {
  while (jobs.length) {
    const [path, expected] = jobs.shift()
    const raw = join(cached, path)
    try {
      if (!existsSync(raw)) await delay(1800)
      const data = existsSync(raw) ? readFileSync(raw) : Buffer.from(await load(path, 'TEXT'), 'base64')
      if (sha('blob', data) !== expected) throw new Error('Checksum mismatch ' + path)
      if (!existsSync(raw)) {
        mkdirSync(dirname(raw), { recursive: true })
        writeFileSync(raw, data, { flag: 'wx' })
      }
      const compress = /\.(aff|dic|dic_delta)$/.test(path)
      const artifact = join(bundle, compress ? path + '.gz' : path)
      mkdirSync(dirname(artifact), { recursive: true })
      const packed = compress ? gzipSync(data, { level: 9 }) : data
      writeFileSync(artifact, packed)
      total += packed.length
      if (++completed % 12 === 0) console.log('Verified', completed, '/', manifest.size)
    } catch (error) {
      failures.push(path)
      console.error(path, error.message)
    }
  }
}
await Promise.all(Array.from({ length: 1 }, () => worker()))
if (failures.length) throw new Error('Incomplete dictionary set: ' + failures.join(', '))
const contents = JSON.stringify({ origin, commit, rootTree, files: Object.fromEntries(manifest) }, null, 2) + '\n'
writeFileSync(join(bundle, 'sources.json'), contents)
console.log('Verified', completed, 'files for', stems.size, 'dictionaries,', total, 'bytes')
