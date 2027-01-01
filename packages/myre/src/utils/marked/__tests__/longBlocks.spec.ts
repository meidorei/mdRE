// @vitest-environment happy-dom

import { Lexer, Marked } from 'marked';
import { describe, expect, it } from 'vitest';
import { MarkdownToState } from '../../../state/markdownToState';
import ExportMarkdown from '../../../state/stateToMarkdown';
import longBlocks from '../extensions/longBlocks';
import { getClipBoardHtml } from '../getClipboardHtml';
import { getHighlightHtml } from '../getHighlightHtml';

function blocks(marked: Marked, src: string, gfm: boolean) {
    return new Lexer({ ...marked.defaults, gfm }).blockTokens(src);
}

describe('long Markdown blocks', () => {
    it.each([false, true])('keeps Marked interruption rules with gfm=%s', (gfm) => {
        const prefix = '正文📝'.repeat(16 * 1024);
        for (const tail of [
            '标题\n   ===\t\n\n\n正文',
            '---\n正文',
            '    ---',
            '***\n===',
            '### Heading\n---',
            '> quotation\n---',
            '1. ordered\n---',
            '2. continuation\n---',
            '  - list\n---',
            '~~~\ncode\n~~~',
            '<div>\n===',
            'a|b\n--|--\na|b',
            '[id]: ./doc.md\n===',
            'a\n   \nb\n---',
            'a\rb\n---',
            'a\u2028b\n===',
            'a\u2029b\n---',
        ]) {
            const src = `${prefix}\n${tail}`;
            const expected = blocks(new Marked(), src, gfm);
            expect(blocks(new Marked(longBlocks()), src, gfm), tail).toEqual(expected);
        }
    });

    it('round-trips the original underline and text around a long heading', () => {
        const markdown = `前文\n\n${'笔记📝'.repeat(16 * 1024)}\n副标题\n===\t\n\n后文\n`;
        const state = new MarkdownToState().generate(markdown);
        expect(state.map(block => block.name)).toEqual(['paragraph', 'setext-heading', 'paragraph']);
        expect(new ExportMarkdown().generate(state) === markdown).toBe(true);
    });

    it('handles millions of continuation lines with and without a Setext underline', () => {
        const lines = 'a\n'.repeat(4 * 1024 * 1024);
        for (const marker of ['', '===']) {
            const tokens = blocks(new Marked(longBlocks()), lines + marker, true);
            expect(tokens).toHaveLength(1);
            expect(tokens[0].type).toBe(marker ? 'heading' : 'paragraph');
            expect(tokens[0].raw === lines + marker).toBe(true);
        }
    }, 30000);

    for (const [name, render] of [['clipboard', getClipBoardHtml], ['export', getHighlightHtml]] as const) {
        it(`renders a very long single line for ${name}`, () => {
            const text = 'a'.repeat(8 * 1024 * 1024);
            expect(render(`${text}\n---`) === `<h2>${text}</h2>\n`).toBe(true);
            expect(render(text) === `<p>${text}</p>\n`).toBe(true);
        }, 30000);
    }
});
