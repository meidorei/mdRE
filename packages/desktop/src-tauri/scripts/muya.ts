import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

// The isolated compiler supplies rust-lld. No cargo fetch, wasm-bindgen,
// generated JS, dev server or runtime lookup is needed by the editor.
export const buildMuyaText = (root: string): string | undefined => {
  const tools = resolve(process.env.MDRE_TAURI_TOOLS || join(root, 'temp/tauri-tools'))
  const target = resolve(process.env.MDRE_TAURI_TARGET || join(tools, 'target'))
  const rustc = join(tools, 'rust/bin/rustc.exe')
  const triple = 'wasm32-unknown-unknown'
  if (!existsSync(rustc) || !existsSync(join(tools, 'rust/lib/rustlib', triple, 'lib'))) {
    console.warn('Muya WebAssembly target unavailable. Using the TypeScript implementation.')
    return
  }
  const output = join(target, 'muya-text')
  const file = join(output, 'muya_text.wasm')
  const temp = resolve(process.env.MDRE_TAURI_TEMP || join(tools, 'tmp'))
  mkdirSync(output, { recursive: true })
  execFileSync(rustc, [
    '--crate-name', 'muya_text', '--edition', '2024', '--target', triple,
    '--crate-type', 'cdylib', '-C', 'opt-level=3', '-C', 'panic=abort',
    '-C', 'lto=fat', '-C', 'strip=symbols', '-D', 'warnings',
    join(root, 'packages/muya/rust/src/lib.rs'), '-o', file
  ], { windowsHide: true, stdio: 'inherit', env: { ...process.env, TEMP: temp, TMP: temp } })
  const bytes = readFileSync(file)
  if (WebAssembly.Module.imports(new WebAssembly.Module(bytes)).length) {
    throw new Error('Unexpected imports in Muya text module')
  }
  return bytes.toString('base64')
}
