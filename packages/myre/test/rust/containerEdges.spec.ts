import { describe, expect, it } from 'vitest';
import { stateFromBlockSpans } from '../../src/state/blockSpans';
import { MarkdownToState } from '../../src/state/markdownToState';
import ExportMarkdown from '../../src/state/stateToMarkdown';
import { rustBlockSpans } from '../../src/utils/rustText';
import { checkRoundTrip, extensionOptions, original } from './reference';

const examples = [
    ' -    甲📝\n\n     乙\n',
    ' -    甲📝\n\n      乙\n',
    '- a\n - b\n  - c\n   - d\n  - e\n - f\n- g\n',
    '- a\n - b\n  - c\n   - d\n    - e\n',
    '  1. first\n  2. second\n\n     继续\n',
    '    代码\n    \n    📝\n',
    '   文本📝\n  ===   \n',
    'foo\n   ----      \n',
    '> Foo\n---\n',
    '> foo\nbar\n===\n',
    '> a\n>\n> b\n续行📝\n',
    '> # Foo\n> bar\nbaz\n',
    '> 1. > 引用📝\n保留原文\n',
    '> 1. > 引用📝\n> 保留原文\n',
    '> 1. > 引用📝\n> \t > 保留原文\n',
    '- a\n- b\n- c\n- d📝\n      - e\n',
    '| A | B |\n:-: | ---:\n甲 | 乙📝\n',
    'A | B\n:---: | ---\nc | d\n',
    '| a | b |\n| --- | --- |\n| 甲 | 乙 |\n> 说明\n',
    '| a | b |\n| --- | --- |\n| 甲 | 乙 |\n短行\n\n后文\n',
    '| a | b |\n| --- | --- |\n| 甲 |\n| a\\|b | 乙 | 其余📝 | x\\|y |\n',
    '| a | b |\n| --- | --- |\n甲 | 乙 | 第三列\n',
];

describe('indentation and container boundaries', () => {
    it.each([false, true])('checks every UTF-16 range and both saves with extensions=%s', (enabled) => {
        const options = extensionOptions(enabled);
        const parser = new MarkdownToState(options);
        const writer = new ExportMarkdown({ listIndentation: 1, fancyLists: enabled });
        for (const sample of examples) {
            for (const md of [sample, `首段📝\n\n${sample}\n末段\n`]) {
                const spans = rustBlockSpans(md, options);
                expect(spans, md).toBeDefined();
                expect(stateFromBlockSpans(md, spans!, enabled), md).toEqual(original(() => parser.generate(md)));
                checkRoundTrip(parser, writer, md, md);
            }
        }
    });

    it('distinguishes the five- and six-space continuations by their physical columns', () => {
        const five = ' -    甲📝\n\n     乙\n';
        const six = five.replace('     乙', '      乙');
        const code = rustBlockSpans(five)!.slice();
        const loose = rustBlockSpans(six)!.slice();
        expect(code).toEqual(Uint32Array.of(0, 9, 11, 6, 9, 0, 11, 17, 19));
        expect(loose).toEqual(Uint32Array.of(0, 18, 12, 6, 9, 0, 17, 18, 31));
        expect(stateFromBlockSpans(five, code)?.at(-1)).toMatchObject({ name: 'code-block', text: ' 乙' });
        expect(stateFromBlockSpans(six, loose)).toMatchObject([{
            name: 'bullet-list',
            children: [{ children: [{ text: '甲📝' }, { text: '乙' }] }],
        }]);
    });

    it.each([
        [' -    甲\n\n      乙\n', ' -    甲\n\n     x乙\n'],
        ['- a\n - b\n  - c\n', '- a\n - b\n x- c\n'],
        ['> 1. > 引用\n> 正文\n', '> 1. > 引用\n  正文\n'],
        ['> 1. > 引用\n> \t > 正文\n', '> 1. > 引用\n>   > 正文\n'],
        ['- 甲\n      - 乙\n', '- 甲\n x    - 乙\n'],
        ['> 1. > 引用\n正文\n', '> 1. > 引用\n# \n'],
        ['   甲\n ---  \n', '   甲\n --=  \n'],
        ['| a | b |\n:-: | ---\nc | d\n', '| a | b |\n -- | ---\nc | d\n'],
        ['| a | b |\n:-: | ---\nc | d\n', '| a | b |\n:-: | ---\nc x d\n'],
    ])('rejects stale ranges after editing %j', (source, stale) => {
        const spans = rustBlockSpans(source)!.slice();
        expect(stale.length).toBe(source.length);
        expect(stateFromBlockSpans(stale, spans)).toBeUndefined();
    });

    it('leaves mismatched header widths and an unfinished ragged row to the lexer', () => {
        const mismatch = '| abc | def |\n| --- |\n| bar |\n';
        expect(rustBlockSpans(mismatch)).toBeUndefined();
        expect(new MarkdownToState().generate(mismatch)).toEqual([{ name: 'paragraph', text: mismatch.trimEnd() }]);
        expect(rustBlockSpans('| a | b |\n| --- | --- |\n| c |')).toBeUndefined();
    });
});
