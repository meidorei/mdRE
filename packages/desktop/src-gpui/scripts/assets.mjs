// Embed the same local resources as the desktop renderer. DirectWrite's
// memory loader needs SFNT data, while Muya ships Open Sans as WOFF 1.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

const output = process.argv[2]
const read = file => {
  console.log('cargo:rerun-if-changed=' + file)
  return readFileSync(file)
}
const locale = JSON.parse(read('../static/locales/zh-CN.json'))
const paths = {
  APP_MENU: 'titleBar.applicationMenu',
  MINIMIZE: 'titleBar.minimize',
  MAXIMIZE: 'titleBar.maximize',
  RESTORE: 'titleBar.restore',
  CLOSE: 'titleBar.close',
  STATS: 'titleBar.documentStatistics.title',
  WORDS: 'menu.counter.words',
  PARAGRAPHS: 'menu.counter.paragraphs',
  CHARACTERS: 'menu.counter.characters',
  ALL: 'menu.counter.charactersWithSpaces',
  READING: 'readingMode.title',
  OUTLINE: 'sideBar.toc.title',
  EXPAND: 'sideBar.toc.expand',
  COLLAPSE: 'sideBar.toc.collapse',
  EMPTY: 'sideBar.toc.empty',
  NEW_TAB: 'menu.file.newTab',
  OPEN: 'menu.file.openFile',
  CLOSE_TAB: 'menu.file.closeTab',
  CLOSE_WINDOW: 'menu.file.closeWindow',
  TOGGLE_OUTLINE: 'menu.view.toggleTableOfContents',
  TOGGLE_TABS: 'menu.view.toggleTabbar',
  NO_TABS: 'recent.noTabsOpen',
  NEW_FILE: 'recent.newFile'
}
const labels = Object.entries(paths).map(([id, key]) => {
  const label = key.split('.').reduce((value, part) => value[part], locale)
  if (typeof label !== 'string') throw new Error('Missing string ' + key)
  return `pub const ${id}: &str = ${JSON.stringify(label)};`
})
writeFileSync(join(output, 'labels.rs'), labels.join('\n'))

function unpackFont (woff) {
  if (woff.toString('ascii', 0, 4) !== 'wOFF') throw new Error('Expected WOFF 1')
  const n = woff.readUInt16BE(12)
  const font = Buffer.alloc(woff.readUInt32BE(16))
  woff.copy(font, 0, 4, 8)
  const log = Math.floor(Math.log2(n))
  font.writeUInt16BE(n, 4)
  font.writeUInt16BE(16 << log, 6)
  font.writeUInt16BE(log, 8)
  font.writeUInt16BE(16 * n - (16 << log), 10)
  let dest = 12 + 16 * n
  let head
  for (let i = 0; i < n; ++i) {
    const src = 44 + 20 * i
    const entry = 12 + 16 * i
    const start = woff.readUInt32BE(src + 4)
    const length = woff.readUInt32BE(src + 8)
    const size = woff.readUInt32BE(src + 12)
    woff.copy(font, entry, src, src + 4)
    woff.copy(font, entry + 4, src + 16, src + 20)
    font.writeUInt32BE(dest, entry + 8)
    font.writeUInt32BE(size, entry + 12)
    if (woff.toString('ascii', src, src + 4) === 'head') head = dest
    const data = woff.subarray(start, start + length)
    const table = length === size ? data : inflateSync(data)
    if (table.length !== size || table.copy(font, dest) !== size) throw new Error('Invalid font table')
    dest += (size + 3) & ~3
  }
  if (!head || dest !== font.length) throw new Error('Invalid SFNT layout')
  font.writeUInt32BE(0, head + 8)
  let sum = 0
  for (let i = 0; i < font.length; i += 4) sum = (sum + font.readUInt32BE(i)) >>> 0
  font.writeUInt32BE((0xb1b0afba - sum) >>> 0, head + 8)
  return font
}

for (const face of ['regular', '700', 'italic', '700italic']) {
  const data = read(`../../muya/src/assets/styles/fonts/open-sans-v27-latin-ext_latin-${face}.woff`)
  writeFileSync(join(output, face + '.ttf'), unpackFont(data))
}
