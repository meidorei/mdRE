import { resolve, dirname } from 'path'
import type { Plugin, PluginOption } from 'vite'
import vue from '@vitejs/plugin-vue'
import svgLoader from 'vite-svg-loader'
import postcssPresetEnv from 'postcss-preset-env'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// Chromium collects invalidation rules across the whole stylesheet. A change
// of editor mode otherwise restyles every classed descendant, and inserting
// a paragraph rechecks every span after it. Match Element Plus's own classes
// at the same specificity, keeping the declarations and cascade order.
const controlSelectors: Plugin = {
  name: 'mdre-control-selectors',
  enforce: 'pre',
  transform(css, id) {
    if (!id.endsWith('/element-plus/dist/index.css')) return
    const icons = [...new Set(css.match(/\.el-icon-[\w-]+/g))]
    const code = css
      .replace(/\.el-input-number\.is-controls-right\[class\*=(large|small)\]/g,
        '.el-input-number.is-controls-right.el-input-number--$1')
      .replace(/\[class\*=el-icon(-?)\]\+span/g, (original, modifier) => {
        const names = modifier ? icons : ['.el-icon', ...icons]
        return names.length ? `:is(${names.join(',')})+span` : original
      })
      .replace('.el-upload-list__item-actions span+span',
        '.el-upload-list__item-actions span:where(.el-upload-list__item-preview)+span')
    return { code, map: null }
  }
}

export const rendererConfig = {
  // The sandboxed renderer accesses Node only through preload and IPC.
  assetsInclude: ['**/*.md'],
  // Some browser dependencies reference Node’s global; map it to globalThis before imports run.
  define: {
    global: 'globalThis'
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src'),
      common: resolve(__dirname, 'src/common'),
      '@shared': resolve(__dirname, 'src/shared'),
      // Shared `common/*` helpers import the bare `path` specifier; route it to
      // a platform-correct module so the renderer never builds mixed-separator
      // paths (#5683).
      path: resolve(__dirname, 'src/renderer/src/node/platformPath.ts')
    },
    extensions: ['.mjs', '.ts', '.js', '.json', '.vue']
  },
  optimizeDeps: {
    // Vite's dev client exposes define.global at runtime for optimized deps.
    include: ['pako', 'pathe']
  },
  plugins: [controlSelectors, vue(), svgLoader()] as PluginOption[],
  css: {
    postcss: {
      plugins: [
        postcssPresetEnv({
          stage: 0,
          features: {
            'nesting-rules': true,
            // Both hosts use Chromium, which supports CSS logical properties
            // natively. Leave them untouched so `padding-inline-start` /
            // `inset-inline-start` mirror correctly under `dir="rtl"` instead
            // of being down-compiled to hard-coded LTR physical props (#4673).
            'logical-properties-and-values': false
          }
        })
      ]
    }
  }
}
