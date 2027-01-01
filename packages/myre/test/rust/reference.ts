import type { MarkdownToState } from '../../src/state/markdownToState';
import type ExportMarkdown from '../../src/state/stateToMarkdown';
import { expect, vi } from 'vitest';

declare const __MYRE_TEXT_WASM__: string;

export function original<T>(run: () => T): T {
    const wasm = __MYRE_TEXT_WASM__;
    vi.stubGlobal('__MYRE_TEXT_WASM__', undefined);
    try {
        return run();
    }
    finally {
        vi.stubGlobal('__MYRE_TEXT_WASM__', wasm);
    }
}

export function extensionOptions(enabled: boolean) {
    return {
        footnote: enabled,
        frontMatter: enabled,
        githubAlerts: enabled,
        multilineBlockquote: enabled,
        fancyLists: enabled,
        texMathDollars: enabled,
        texMathGfm: enabled,
        texMathSingleBackslash: enabled,
        texMathDoubleBackslash: enabled,
        trimUnnecessaryCodeBlockEmptyLines: enabled,
    };
}

export function bothSaves(parser: MarkdownToState, writer: ExportMarkdown, markdown: string) {
    const tree = parser.generate(markdown);
    const saved = writer.generate(tree);
    const reopened = parser.generate(saved);
    return { tree, saved, reopened, second: writer.generate(reopened) };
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
    return { saved, reopened };
}
