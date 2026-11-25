import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Explorer remembers the selected ProgId, including across reinstalls.

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const script = readFileSync(
  path.resolve(__dirname, '../../../build/windows/installer.nsh'),
  'utf8'
)

const EXTENSIONS = ['.md', '.markdown', '.mmd', '.mdown', '.mdtxt', '.mdtext', '.mdx']

const macroBody = (name: string): string => {
  const start = script.indexOf(`!macro ${name}`)
  expect(start, `the ${name} macro is missing`).toBeGreaterThan(-1)
  const end = script.indexOf('!macroend', start)
  expect(end, `the ${name} macro is not terminated`).toBeGreaterThan(start)
  return script.slice(start, end)
}

const customInstall = macroBody('customInstall')
const customUnInstall = macroBody('customUnInstall')
const associateExtension = macroBody('mdreAssociateExtension')
const unassociateExtension = macroBody('mdreUnassociateExtension')

describe('Windows Markdown file association (build/windows/installer.nsh)', () => {
  it('registers the mdRE ProgId', () => {
    expect(script).toMatch(/!define\s+MDRE_PROGID\s+"mdRE\.Document"/)
  })

  it('registers without prompting, so no answer can leave the ProgId deleted', () => {
    expect(customInstall).not.toMatch(/MessageBox/)
  })

  it('offers the ProgId for every supported Markdown extension', () => {
    for (const ext of EXTENSIONS) {
      expect(customInstall, `${ext} is not associated`).toContain(`"${ext}"`)
    }
    expect(customInstall).toContain('MDRE_PROGID')
  })

  it('offers mdRE in "Open with" and preserves the existing association', () => {
    expect(associateExtension).toContain(
      'WriteRegNone SHELL_CONTEXT "Software\\Classes\\${EXT}\\OpenWithProgids" "${MDRE_PROGID}"'
    )
    expect(associateExtension).not.toMatch(/WriteRegStr|UserChoice/)
  })

  it('writes one open command with a quoted executable path and document path', () => {
    expect(customInstall.match(/shell\\open\\command/g)).toHaveLength(1)
    expect(customInstall).toContain('"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" "%1"')
  })

  it('keeps the association when the uninstaller runs as part of an update', () => {
    const guardStart = customUnInstall.search(/\$\{ifNot\}\s+\$\{isUpdated\}/)
    expect(guardStart, 'the removal is not guarded by isUpdated').toBeGreaterThan(-1)
    const guarded = customUnInstall.slice(guardStart)
    const guardEnd = guarded.search(/\$\{endIf\}/i)
    expect(guardEnd, 'the isUpdated guard is not closed').toBeGreaterThan(-1)
    const guardedBody = guarded.slice(0, guardEnd)
    expect(guardedBody).toContain('MDRE_PROGID')
    for (const ext of EXTENSIONS) {
      expect(guardedBody, `${ext} is unregistered outside the guard`).toContain(`"${ext}"`)
    }
  })

  it('removes only its own registry entries and offers to remove its user data on uninstall', () => {
    expect(unassociateExtension).toContain(
      'DeleteRegValue SHELL_CONTEXT "Software\\Classes\\${EXT}\\OpenWithProgids" "${MDRE_PROGID}"'
    )
    expect(unassociateExtension).not.toContain('DeleteRegKey')
    expect(customUnInstall.match(/DeleteRegKey[^\r\n]*/g)).toEqual([
      'DeleteRegKey SHELL_CONTEXT "Software\\Classes\\${MDRE_PROGID}"'
    ])
    expect(customUnInstall).toContain('RMDir /r "$APPDATA\\mdre"')
  })
})
