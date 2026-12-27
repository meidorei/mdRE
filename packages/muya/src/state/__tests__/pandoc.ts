import { execFileSync, spawnSync } from 'node:child_process';
import process from 'node:process';

// Use the same converter as the desktop tests without modifying PATH. A
// missing optional CLI is fine, but an explicitly selected binary must work.
const executable = process.env.MARKTEXT_PANDOC || 'pandoc';
const probe = spawnSync(executable, ['--version'], { encoding: 'utf8', windowsHide: true });
if (probe.error && (process.env.MARKTEXT_PANDOC || (probe.error as NodeJS.ErrnoException).code !== 'ENOENT'))
    throw probe.error;

export const pandocVersion = /^pandoc(?:\.exe)? (\S+)/i.exec(probe.stdout ?? '')?.[1];
if (!probe.error && (probe.status !== 0 || !pandocVersion))
    throw new Error(`Cannot identify Pandoc at ${executable}`);

export function readPandoc(markdown: string, format: 'html' | 'json') {
    return execFileSync(executable, ['-f', 'markdown', '-t', format], {
        input: markdown,
        encoding: 'utf8',
        windowsHide: true,
    });
}
