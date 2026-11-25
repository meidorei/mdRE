import path from 'node:path'
import { isExecutableFile } from 'common/filesystem'

export const findBundledPandoc = (): string | null => {
  const { platform, resourcesPath } = process
  if (platform !== 'win32' || !resourcesPath) return null

  const binary = path.join(resourcesPath, 'pandoc', 'pandoc.exe')
  return isExecutableFile(binary) ? binary : null
}
