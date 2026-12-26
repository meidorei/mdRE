import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { vi } from 'vitest';

const artifact = process.env.MUYA_TEST_WASM || resolve('../../temp/tauri-tools/target/muya-text/muya_text.wasm');
vi.stubGlobal('__MUYA_TEXT_WASM__', readFileSync(artifact, 'base64'));
