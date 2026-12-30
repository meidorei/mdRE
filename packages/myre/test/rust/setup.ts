import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { vi } from 'vitest';

const artifact = process.env.MYRE_TEST_WASM || resolve('../../temp/tauri-tools/target/myre-text/myre_text.wasm');
vi.stubGlobal('__MYRE_TEXT_WASM__', readFileSync(artifact, 'base64'));
