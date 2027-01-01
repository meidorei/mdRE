import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { defineConfig, normalizePath, type HtmlTagDescriptor, type Plugin } from 'vite'
import { rendererConfig } from './renderer.vite.config'
import { buildMyREText } from './src-tauri/scripts/myre'
import conversionLabels from './src-tauri/conversion-locales.json'
import keybindings from './src/main/keyboard/keybindingsWindows'
import { createDefaultLayout } from './src/shared/applicationState/defaults'
import { RECOVERY_DEFAULTS } from './src/shared/types/preferences'
import { DANGEROUS_EXECUTABLE_EXTENSIONS } from './src/common/filesystem/paths'
import { PANDOC_EXTENSIONS, PANDOC_EXPORT_FORMATS } from './src/shared/pandocFormats'
import { ENCODING_NAME_MAP } from './src/common/encoding'
import { getApplicationBackgroundColor, oneDarkThemes, railscastsThemes, themeBackgroundColors } from './src/common/theme'

// Mermaid has its own version of KaTeX. Keep that copy lazy so only the
// editor's typesetter and mhchem extension are preloaded.
const editorMath = normalizePath(dirname(createRequire(import.meta.url).resolve('katex'))) + '/'
const myREText = buildMyREText(resolve(__dirname, '../..'))

// Use the Electron HTML, Vue components, assets and PostCSS pipeline unchanged.
// The transport must be installed before the first import that reads process.platform.
const hostEntry: Plugin = {
  name: 'mdre-windows-entry',
  enforce: 'pre',
  // These fallback locales ship inside the renderer. Other locales are
  // loaded from the Windows host, which applies the same labels in build.rs.
  load(id) {
    const match = normalizePath(id).match(/\/static\/locales\/(en|zh-CN)\.json$/)
    if (!match) return
    const labels = conversionLabels[match[1] as 'en' | 'zh-CN']
    const locale = JSON.parse(readFileSync(id, 'utf8'))
    locale.menu.file.convertWithPandoc = labels.title
    locale.menu.file.importReview = labels.importReview
    const { title, description, detailedDescription } = labels
    Object.assign(locale.preferences.general.pandoc, { title, description, detailedDescription })
    delete locale.dialog.installPandoc
    return JSON.stringify(locale)
  },
  // The menu factories are shared with Electron. Bind only their native imports
  // to the Windows command adapters. No Electron main-process module or Node
  // filesystem dependency should enter the webview through these imports.
  resolveId(source, importer) {
    const path = importer?.replaceAll('\\', '/')
    if (!path?.match(/\/src\/main\/menu\/(?:templates\/[^/]+|actions\/view)\.ts$/) &&
        !path?.endsWith('/src/main/contextMenu/editor/menuItems.ts')) return
    // Windows native separators and Vite's POSIX module ids must resolve to one
    // module instance, so menu callbacks and translations share the live state.
    const moduleId = (file: string) => normalizePath(resolve(__dirname, file))
    if (source === '../../i18n') return moduleId('src/renderer/src/i18n/index.ts')
    if (source === '../../utils/pandoc') return moduleId('src/shared/pandocFormats.ts')
    if (['electron', '../../config', '../../windows/utils', '../actions/edit', '../actions/file',
      '../actions/help', '../actions/marktext', '../actions/theme', '../actions/window'].includes(source)) {
      return moduleId('src/renderer/src/host/menuActions.ts')
    }
  },
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'windows-defaults.json',
      source: JSON.stringify({
        keybindings: Object.fromEntries(keybindings),
        layout: createDefaultLayout(JSON.parse(readFileSync(resolve(__dirname, 'static/preference.json'), 'utf8'))),
        recovery: RECOVERY_DEFAULTS,
        executables: DANGEROUS_EXECUTABLE_EXTENSIONS,
        encodings: ENCODING_NAME_MAP,
        darkThemes: [...railscastsThemes, ...oneDarkThemes],
        backgrounds: Object.fromEntries(
          [...new Set(['light', ...themeBackgroundColors.keys(), ...railscastsThemes, ...oneDarkThemes])]
            .map(theme => [theme, getApplicationBackgroundColor(theme)])
        ),
        pandocImport: PANDOC_EXTENSIONS,
        pandocExport: PANDOC_EXPORT_FORMATS
      })
    })
  },
  transformIndexHtml: {
    order: 'pre',
    handler(html) {
      return html
        // Only the bridge can start while the editor styles are loading.
        .replace('src="/src/main.ts"', 'async src="/src/host/tauri-entry.ts"')
        .replace("script-src 'self';", myREText ? "script-src 'self' 'wasm-unsafe-eval';" : "script-src 'self';")
        .replace("default-src 'self';", [
          "default-src 'self';",
          "connect-src 'self' ipc: http://ipc.localhost http://mdre.localhost;"
        ].join(' '))
    }
  }
}

// Fetch the editor modules while the WebView is waiting for desktop_boot.
// modulepreload compiles them without evaluating any bridge-dependent code.
const preloadRenderer: Plugin = {
  name: 'mdre-preload-renderer',
  transformIndexHtml: {
    order: 'post',
    handler(_html, { bundle }) {
      if (!bundle) return []
      const tags: HtmlTagDescriptor[] = []
      // Keep the CSP and the small bridge entry ahead of the large editor fetches.
      const seen = new Set<string>()
      const add = (file: string): void => {
        if (seen.has(file)) return
        seen.add(file)
        const chunk = bundle[file]
        if (chunk?.type !== 'chunk') return
        tags.push({ tag: 'link', injectTo: 'head', attrs: { rel: 'modulepreload', crossorigin: true, href: './' + file } })
        for (const css of chunk.viteMetadata?.importedCss ?? []) {
          if (seen.has(css)) continue
          seen.add(css)
          // Apply the shared stylesheet while the modules compile. Vite
          // reuses this link when the renderer is imported after boot.
          tags.push({ tag: 'link', injectTo: 'head', attrs: { rel: 'stylesheet', crossorigin: true, href: './' + css } })
        }
        for (const dependency of chunk.imports) add(dependency)
      }
      const chunks = Object.values(bundle)
      // Vite already preloads the complete static import graph of each
      // entry, including dependencies shared by the bridge and editor.
      const rememberEntry = (file: string): void => {
        if (seen.has(file)) return
        seen.add(file)
        const part = bundle[file]
        if (part?.type === 'chunk') part.imports.forEach(rememberEntry)
      }
      for (const entry of chunks) {
        if (entry.type === 'chunk' && entry.isEntry) rememberEntry(entry.fileName)
      }
      for (const chunk of chunks) {
        if (chunk.type !== 'chunk') continue
        // A module shared with the native menu can be emitted without a
        // facadeModuleId. Its module id is still present on the owning chunk.
        if (chunk.moduleIds.some(id => /\/src\/renderer\/src\/(main|host\/shortcuts)\.ts$/.test(normalizePath(id)))) {
          add(chunk.fileName)
        }
      }
      return tags
    }
  }
}

export default defineConfig({
  ...rendererConfig,
  define: {
    ...rendererConfig.define,
    __MYRE_TEXT_WASM__: JSON.stringify(myREText) ?? 'undefined'
  },
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  publicDir: false,
  plugins: [hostEntry, ...rendererConfig.plugins, preloadRenderer],
  resolve: {
    ...rendererConfig.resolve,
    alias: {
      ...rendererConfig.resolve.alias,
      'electron-log/renderer': resolve(__dirname, 'src/renderer/src/host/log.ts'),
      'electron-log': resolve(__dirname, 'src/renderer/src/host/log.ts')
    }
  },
  build: {
    outDir: resolve(__dirname, 'dist/tauri-ui'),
    emptyOutDir: true,
    // Compile the independent, data-heavy imports in parallel with
    // the main module. They remain synchronous imports, including for the
    // first formula, emoji or sidebar icon in a reopened document.
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            // Keep the preload helper with the bridge so highlighting runs
            // only after window.electron has been installed. The small library
            // groups isolate feature probes which ask V8 for stack locations
            // and would otherwise make it reparse the entire editor on startup.
            { name: 'bridge', priority: 2, includeDependenciesRecursively: true, test: /\/src\/host\/tauri-entry\.ts$/ },
            { name: 'control-helpers', priority: 1, test: /\/node_modules\/lodash-es\// },
            { name: 'highlight', includeDependenciesRecursively: true, test: /\/myre\/src\/utils\/prism\/index\.ts$/ },
            { name: 'markup', includeDependenciesRecursively: true, test: /\/myre\/src\/utils\/snabbdom\.ts$/ },
            { name: 'controls', includeDependenciesRecursively: true, test: /\/node_modules\/element-plus\/es\/.*\.mjs$/ },
            { name: 'math-typesetting', test: id => id.endsWith('.mjs') && normalizePath(id).startsWith(editorMath) },
            { name: 'file-icons', test: /\/node_modules\/@marktext\/file-icons\/build\/index\.mjs$/ },
            { name: 'emoji-list', test: /\/myre\/src\/config\/emojis\.ts$/ },
            // The theme strings have no side effects. The engine remains
            // synchronous, but can compile alongside Vue and the desktop host.
            { name: 'style-text', test: /\.css\?inline$/ },
            { name: 'myre-text', test: /\/myre\/src\/utils\/(?:rustText|logger)\.ts$/ },
            {
              name: 'markdown-tools',
              includeDependenciesRecursively: true,
              test: /\/node_modules\/(?:dompurify|marked|entities|fast-diff|ot-json1|ot-text-unicode|turndown)\//
            }
          ]
        }
      }
    },
    // Keep the same CSS pipeline as electron-vite, including legacy declarations.
    cssMinify: false,
    target: 'es2022'
  }
})
