import { resolve, dirname } from 'path'
import type { PluginOption } from 'vite'
import vue from '@vitejs/plugin-vue'
import svgLoader from 'vite-svg-loader'
import postcssPresetEnv from 'postcss-preset-env'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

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
  plugins: [vue(), svgLoader()] as PluginOption[],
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
