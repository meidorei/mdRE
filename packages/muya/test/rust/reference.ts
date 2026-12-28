import type { MarkdownToState } from '../../src/state/markdownToState';
import type ExportMarkdown from '../../src/state/stateToMarkdown';
import { expect, vi } from 'vitest';

declare const __MUYA_TEXT_WASM__: string;

export function original<T>(run: () => T): T {
    const wasm = __MUYA_TEXT_WASM__;
    vi.stubGlobal('__MUYA_TEXT_WASM__', undefined);
    try {
        return run();
    }
    finally {
        vi.stubGlobal('__MUYA_TEXT_WASM__', wasm);
    }
}

export function checkRoundTrip(parser: MarkdownToState, writer: ExportMarkdown, input: string, context: string) {
    const reference = original(() => parser.generate(input));
    const doc = parser.generate(input);
    expect(doc, context).toEqual(reference);
    const saved = writer.generate(doc);
    expect(saved, context).toBe(original(() => writer.generate(reference)));
    const reopened = parser.generate(saved);
    expect(reopened, context).toEqual(reference);
    expect(original(() => parser.generate(saved)), context).toEqual(reference);
    expect(writer.generate(reopened), context).toBe(saved);
}
