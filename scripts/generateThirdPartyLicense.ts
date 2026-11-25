/* eslint-disable @typescript-eslint/ban-ts-comment, @typescript-eslint/no-require-imports */
// @ts-nocheck
'use strict'

const path = require('path')
const fs = require('fs')
const thirdPartyChecker = require('./thirdPartyChecker.js')
const desktopRoot = path.resolve(__dirname, '..', 'packages/desktop')

thirdPartyChecker.getLicenses(desktopRoot, (err, packages) => {
  if (err) {
    console.log(`[ERROR] ${err}`)
    process.exitCode = 1
    return
  }

  let summary = ''
  let licenseList = ''
  let index = 1
  const addedKeys = {}

  // Vendored sources are shipped without an entry in the dependency graph.
  packages['@hfelix/electron-localshortcut@4.0.1 (vendored)'] = {
    licenses: 'MIT',
    licenseText: fs.readFileSync(path.join(desktopRoot, 'src/common/localShortcut/LICENSE'), 'utf8')
  }

  Object.keys(packages).forEach((key) => {
    let packageName = key
    const nameRegex = /(^.+)(?:@)/.exec(key)
    if (nameRegex && nameRegex[1]) {
      packageName = nameRegex[1]
    }

    if (Object.hasOwn(addedKeys, packageName)) {
      return
    }
    addedKeys[packageName] = 1

    const { licenses, licenseFile, licenseText, noticeFile } = packages[key]
    const license = licenseFile ? fs.readFileSync(licenseFile, 'utf8').trimEnd() : licenseText
    const notice = noticeFile ? fs.readFileSync(noticeFile, 'utf8').trimEnd() : ''
    const attribution = [license || `License: ${licenses}`, notice].filter(Boolean).join('\n\n')
    summary += `${index++}. ${packageName} (${licenses})\n`
    licenseList += `# ${packageName} (${licenses})
-------------------------------------------------\

${attribution}
\n\n
`
  })

  const output = `# Third Party Notices
-------------------------------------------------

Third-party license notices for mdRE.

-------------------------------------------------
# Summary
-------------------------------------------------

${summary}

-------------------------------------------------
# Licenses
-------------------------------------------------

${licenseList}
`

  fs.writeFileSync(path.resolve(desktopRoot, 'build', 'THIRD-PARTY-LICENSES.txt'), output)
  console.log('THIRD-PARTY-LICENSES.txt generated successfully.')
})
