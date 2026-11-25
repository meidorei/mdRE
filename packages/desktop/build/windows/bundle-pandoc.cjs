const { execFile } = require('node:child_process')
const { copyFile, mkdir, stat, writeFile } = require('node:fs/promises')
const path = require('node:path')
const { promisify } = require('node:util')
const { Arch } = require('electron-builder')

const files = ['pandoc.exe', 'COPYING.rtf', 'COPYRIGHT.txt']
const run = promisify(execFile)

module.exports = async (context) => {
  const pandocDir = process.env.MDRE_PANDOC_WIN_X64_DIR
  if (!pandocDir || context.electronPlatformName !== 'win32' || context.arch !== Arch.x64) return

  if (context.targets.some(({ name }) => name !== 'zip' && name !== 'dir')) {
    throw new Error('MDRE_PANDOC_WIN_X64_DIR requires a Windows x64 zip or dir build.')
  }

  const source = path.resolve(pandocDir)
  for (const file of files) {
    const input = path.join(source, file)
    const fileInfo = await stat(input, { throwIfNoEntry: false })
    if (!fileInfo?.isFile() || fileInfo.size === 0) {
      throw new Error(`MDRE_PANDOC_WIN_X64_DIR is missing a nonempty ${input}`)
    }
  }

  const pandoc = path.join(source, 'pandoc.exe')
  const { stdout } = await run(pandoc, ['--version'], { timeout: 10000, windowsHide: true })
  const version = /^pandoc (\d+(?:\.\d+)+)(?:\r?\n|$)/.exec(stdout)?.[1]
  if (!version) {
    throw new Error(`Cannot identify the Pandoc release from "${pandoc} --version".`)
  }

  const output = path.join(context.appOutDir, 'resources', 'pandoc')
  await mkdir(output, { recursive: true })
  for (const file of files) {
    await copyFile(path.join(source, file), path.join(output, file))
  }

  const upstream = 'https://github.com/jgm/pandoc'
  const sourceNotice = [
    `Pandoc ${version}`,
    '',
    `Upstream release: ${upstream}/releases/tag/${version}`,
    `Upstream source: ${upstream}/archive/refs/tags/${version}.tar.gz`,
    '',
    'See COPYING.rtf and COPYRIGHT.txt for licensing and copyright information.',
    ''
  ].join('\n')
  await writeFile(path.join(output, 'SOURCE.txt'), sourceNotice)
}
