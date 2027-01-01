import type { TState } from '../../src/state/types';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { expect, it } from 'vitest';
import { stateFromBlockSpans } from '../../src/state/blockSpans';
import { MarkdownToState } from '../../src/state/markdownToState';
import ExportMarkdown from '../../src/state/stateToMarkdown';
import { rustBlockSpans } from '../../src/utils/rustText';
import { bothSaves, extensionOptions, original } from './reference';

const starts = [
    '&nbsp;',
    '&#35; Heading',
    '&#x2D; item',
    '&hellip; | 标题',
    '&ne; **📝**',
    '&',
    '&&',
    '&amp; > x',
    '<https://example.org/📝?a=1&b=2>',
    '<file:///D:/note.md>',
    '<书@例子.com>',
    '<MAILTO:foo@bar.com>',
    '<pre:x>',
    '<div@bar>',
    '<https://x> <b>',
    '<a href="x:y">',
    '<example:📝>',
    '<foo+tag@bar.local>',
    '[Foo   Bar]',
    '[foo bar]: ./file.md',
    '[C++]',
    '[v1.2]:  ./docs/a.md  "📝"',
    '[a]: ./file.md "[a]"',
    '[foo   BAR]: ./later.md',
    '~~~txt\n文📝\n ~~~~~  ',
    '````js\n```\n`````',
    '~~~math\n  α \n  ~~~~',
    '> - a\n>   ~~~\n>   b\n>   ~~~~',
    '- a\n  ```\n  x\n  ````  ',
];

const neighbors = [
    '',
    'plain',
    '📝',
    '# 甲',
    '## 结束 ###',
    '---',
    '--',
    '***',
    '_ _ _',
    '===',
    '== ',
    '   ---',
    '   ===',
    '- item',
    '1. two',
    '2. two',
    '- [x] 任务',
    '- [ ] next',
    '> 引文',
    '> [!NOTE]\n> body',
    '~~~txt\ncode\n~~~',
    '```\nx\n```',
    '| A |\n| - |\n| x |',
    'foo | bar',
    '   bar',
    'a\tb',
    '[x]: ./x',
    '<!-- -->',
    '[x]',
    '[foo BAR]',
    '[旁边][Foo  BAR]',
    '~~~',
    '$$\nx\n$$',
    '<u>x</u>',
    '<div>\n演示\n</div>',
    '[^n]: note',
    ':::',
    '✳',
    '\\*x',
    ...starts,
];

function* adjacentBlocks() {
    for (const neighbor of neighbors) {
        for (const start of starts) {
            for (const gap of ['\n', '\n\n', '\n\n\n']) {
                yield start + gap + neighbor;
                yield neighbor + gap + start;
                yield `前文\n\n${start}${gap}${neighbor}\n\n末尾\n`;
            }
        }
        for (const text of ['&amp; 文字', '&#42; title', '&', '&nbsp;', '<http://x>', '[foo   bar]']) {
            for (const prefix of ['- ', '1. ', '> ', '> - ', '- [x] ']) {
                yield `${prefix}${text}\n${neighbor}`;
                yield `${prefix}${text}\n  ${neighbor}\n- 下一项`;
            }
        }
    }
}

function* definitions() {
    const labels = ['Foo   Bar', 'a', 'C++', 'v1.2', '📝', '𐐀', ' a', 'b ', 'a.b', 'K', 'ẞ', 'ß', 'a_9', 'i-1'];
    const urls = ['./x', '../a.md#heading', '../../目录/笔记.mD', '/', 'folder/test?x&v=#1', 'a', 'mailto:a@b', 'https://x/'];
    const titles = ['', ' ""', '  "标题"', ' \'带 [a] 标题\'', ' "click (📝)"', ' "unfinished', '  (ok)'];
    for (const label of labels) {
        for (const gap of [' ', '    ', '\t', '']) {
            for (const url of urls) {
                for (const title of titles) {
                    const line = `[${label}]:${gap}${url}${title}`;
                    yield line;
                    yield `[文档][${label}]\n\n[${label}]\n\n${line}\n${line}\n`;
                }
            }
        }
    }
}

function* fenceBodies(open: string, close: string, lines: string[]) {
    for (const indent of [0, 1, 2, 3, 4])
        yield [open, ...lines, ' '.repeat(indent) + close, '正文'].join('\n');

    const rest = [...lines, close].map(line => `  ${line}`);
    for (const prefix of ['', '> ']) {
        const wrap = (line: string) => prefix + line;
        yield ['- intro', `  ${open}`, ...rest, '  end', '- done'].map(wrap).join('\n');
        yield [`- ${open}`, ...rest, '- done'].map(wrap).join('\n');
    }
}

function* fences() {
    for (const char of ['~', '`']) {
        for (const width of [3, 4, 6]) {
            const marker = char.repeat(width);
            const short = marker.slice(1);
            const closers = [short, marker, marker + char, `${marker}${char.repeat(3)}  `, `${marker} ${char}`, marker + (char === '~' ? '`' : '~')];
            const bodies = [[], ['正文📝'], ['  a  ', '', '   b'], [short], [`  ${marker}`], ['title', '---'], [`a${marker}b`]];
            for (const info of ['', 'cpp', ' js  ', 'math', 'txt', 'mermaid']) {
                for (const close of closers) {
                    for (const lines of bodies)
                        yield* fenceBodies(marker + info, close, lines);
                }
            }
        }
    }
}

// A code line can resemble an end marker when it is written back. Widening
// that fence is allowed only if the code and every other property survive.
function checkReopened(tree: TState[], reopened: TState[], context: string) {
    if (isDeepStrictEqual(tree, reopened))
        return;
    const [before] = tree;
    const [after] = reopened;
    assert.equal(tree.length, 1, context);
    assert.ok(before?.name === 'code-block' && after?.name === 'code-block', context);
    const { fenceLength } = after.meta;
    assert.ok(fenceLength && fenceLength > (before.meta.fenceLength ?? 3), context);
    assert.deepEqual(reopened, [{ ...before, meta: { ...before.meta, fenceLength } }], context);
}

const inputs = new Set([...adjacentBlocks(), ...definitions(), ...fences()]);

it.each([false, true])('keeps both saves stable at mixed block boundaries with extensions=%s', (enabled) => {
    const options = extensionOptions(enabled);
    const parser = new MarkdownToState(options);
    const writer = new ExportMarkdown({ listIndentation: 1, fancyLists: enabled, frontMatter: enabled });
    expect(inputs.size).toBe(39185);
    for (const source of inputs) {
        const context = JSON.stringify(source);
        const reference = original(() => bothSaves(parser, writer, source));
        const spans = rustBlockSpans(source, options);
        if (spans)
            assert.deepEqual(stateFromBlockSpans(source, spans, enabled), reference.tree, context);
        const actual = bothSaves(parser, writer, source);
        assert.deepEqual(actual, reference, context);
        assert.equal(actual.second, actual.saved, context);
        checkReopened(actual.tree, actual.reopened, context);
    }
}, 120000);
