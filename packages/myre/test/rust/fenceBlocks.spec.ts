import { describe, expect, it } from 'vitest';
import { stateFromBlockSpans } from '../../src/state/blockSpans';
import { MarkdownToState } from '../../src/state/markdownToState';
import ExportMarkdown from '../../src/state/stateToMarkdown';
import { rustBlockSpans } from '../../src/utils/rustText';
import { checkRoundTrip, original } from './reference';

describe('closing fence boundaries in the Rust block index', () => {
    it.each([false, true])('preserves the opening marker, body and following paragraph with trim=%s', (trim) => {
        const options = { trimUnnecessaryCodeBlockEmptyLines: trim, texMathGfm: true };
        const parser = new MarkdownToState(options);
        for (const char of ['`', '~']) {
            for (const [width, extra, indent] of [[3, 0, 1], [3, 2, 3], [4, 2, 0], [6, 0, 2]]) {
                const marker = char.repeat(width);
                const close = `${' '.repeat(indent)}${char.repeat(width + extra)}  `;
                for (const [info, body] of [
                    ['js', `\n第一行📝  \n${char.repeat(width - 1)}\n    code\n`],
                    ['txt', ''],
                    ['math', 'x + y'],
                ]) {
                    const raw = [marker + info, body, close].join('\n');
                    const markdown = `开头📝\n${raw}\n末尾\n`;
                    const from = markdown.indexOf(marker);
                    const end = from + raw.length;
                    const spans = rustBlockSpans(markdown, options);
                    expect(spans, markdown).toEqual(Uint32Array.of(0, from - 1, 0, from, end, info === 'math' ? 16 : 9, end + 1, markdown.length - 1, 0));
                    expect(stateFromBlockSpans(markdown, spans!, trim), markdown).toEqual(original(() => parser.generate(markdown)));
                    checkRoundTrip(parser, new ExportMarkdown(), markdown, markdown);
                }
            }
        }
    });

    it('rejects incomplete or ambiguous closes as a whole', () => {
        for (const close of ['~~', '~~~~x', '~~~ ~', '~~~`', '    ~~~', '\t~~~', '```', '~~~\t']) {
            const input = `before\n\n~~~txt\ncode\n${close}\n\nafter`;
            expect(rustBlockSpans(input), input).toBeUndefined();
        }
    });

    it('checks the opening run, closing run and any earlier close on a stale index', () => {
        const input = '~~~~js\n📝\ncode\n  ~~~~~ ';
        const spans = rustBlockSpans(input)!.slice();
        for (const stale of [
            input.replace('~~~~js', '~~~~~~'),
            input.replace('~~~~~ ', '~~~   '),
            input.replace('~~~~~ ', '~~~~~x'),
            input.replace('~~~~~ ', '~~~~` '),
            input.replace('code', '~~~~'),
        ]) {
            expect(stale.length).toBe(input.length);
            expect(stateFromBlockSpans(stale, spans), stale).toBeUndefined();
        }
    });
});
