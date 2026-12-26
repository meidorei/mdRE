import type { ISpecExample } from '../spec/runner';
// @ts-expect-error commonmark-spec is plain CommonJS without declarations
import cms from 'commonmark-spec';
import { describe, expect, it, vi } from 'vitest';
import { CodeSpanScanner } from '../../src/inline/parser/codeSpan';
import { parseInline } from '../../src/inline/parser/lexer';
import { stateFromBlockSpans } from '../../src/state/blockSpans';
import { MarkdownToState } from '../../src/state/markdownToState';
import ExportMarkdown from '../../src/state/stateToMarkdown';
import { rustBackticks, rustBlockSpans, rustContentKey, rustInlineRuns, rustMeasure } from '../../src/utils/rustText';
import { analyzeText, hashContent, wordCount } from '../../src/utils/text';
import gfmExamples from '../spec/fixtures/gfm-spec-0.29-gfm.json';

declare const __MUYA_TEXT_WASM__: string;

function original<T>(run: () => T): T {
    const wasm = __MUYA_TEXT_WASM__;
    vi.stubGlobal('__MUYA_TEXT_WASM__', undefined);
    try {
        return run();
    }
    finally {
        vi.stubGlobal('__MUYA_TEXT_WASM__', wasm);
    }
}

describe('editor text operations compiled from Rust', () => {
    it('runs the compiled exports and preserves unsigned UTF-16 keys across memory growth', () => {
        expect(rustContentKey('a')).toBe(0xAF63DC4C8601EC8Cn);
        const units = Array.from({ length: 65536 }, (_, i) => String.fromCharCode(i)).join('');
        for (const text of [
            '',
            'a文b 📝\n\nc',
            '\n',
            '\n\n\n',
            'x\r\n \n',
            '👨‍👩‍👧‍👦',
            '\uD800\u200B\uDFFF',
            'ascii '.repeat(2000),
            `${'a'.repeat(256)}你`,
            `${'a'.repeat(1024)}📝`,
            `${'a'.repeat(512)}\uD800`,
            `${'b'.repeat(512)}\r\n`,
            units,
            units.repeat(8),
            'small again\n',
        ]) {
            const expected = original(() => ({ wordCount: wordCount(text), contentKey: hashContent(text) }));
            expect(rustMeasure(text, true)).toEqual(expected);
            expect(analyzeText(text)).toEqual(expected);
            expect(rustContentKey(text)).toBe(expected.contentKey);
            expect(wordCount(text)).toEqual(expected.wordCount);
        }
    });

    it('leaves an oversized input to the fallback and can still handle the next edit', () => {
        const text = 'x'.repeat(8 * 1024 * 1024 + 1);
        expect(rustMeasure(text, true)).toBeUndefined();
        expect(analyzeText(text)).toEqual(original(() => analyzeText(text)));
        expect(rustMeasure('next', true)).toBeDefined();
    });

    it('keeps literal runs independent across nested frames and WebAssembly memory growth', () => {
        expect(rustInlineRuns('中文文字📝 with spaces  ')).toBe('literal');
        const runs = rustInlineRuns('a📝b  \nmore');
        expect([...runs!]).toEqual([0, 4, 7, 11]);
        expect(rustInlineRuns('long **bold** '.repeat(10000))).toHaveLength(40000);
        expect([...runs!]).toEqual([0, 4, 7, 11]);
        expect(rustInlineRuns('a+b@example.org')).toBeUndefined();
        for (const url of ['https://example.test', 'www.example.org', 'ftp://127.0.0.1']) {
            const source = `note ${url} here`;
            const index = rustInlineRuns(source);
            expect(index?.slice(0, 2)).toEqual(Uint32Array.of(0, 5));
            expect(parseInline(source)).toEqual(original(() => parseInline(source)));
        }
    });

    it('matches complete backtick runs, escaped openers and partial child windows', () => {
        const text = '📝`a``b\\`c``d```';
        const saved = rustBackticks(text);
        expect(rustBackticks('`x'.repeat(32769))).toBeUndefined();
        expect(rustBackticks('`reused`')).toHaveLength(8);
        expect(saved).toEqual(Uint32Array.of(2, 3, 9, 0, 4, 6, 12, 9, 8, 9, 0, 0, 10, 12, 0, 0, 13, 16, 0, 0));
        for (const source of [text, '\\``ab` ending', '``a`` and `b`', '```````', '`a``b```c`', 'a `x` '.repeat(80)]) {
            const expected = original(() => new CodeSpanScanner(source));
            const scanner = new CodeSpanScanner(source);
            for (const match of source.matchAll(/`+/g))
                expect(scanner.read(match.index)).toEqual(expected.read(match.index));
            const partial = scanner.view(1, source.length - 1);
            const reference = expected.view(1, source.length - 1);
            for (let pos = -1; pos <= source.length; pos++) {
                expect(scanner.read(pos)).toEqual(expected.read(pos));
                expect(partial.read(pos)).toEqual(reference.read(pos));
            }
            expect(parseInline(source)).toEqual(original(() => parseInline(source)));
        }
    });

    it('matches live tokens, parent arrays and UTF-16 ranges through nested and mixed syntax', () => {
        const inputs = [
            'Plain words  \t',
            '文字📝 before *italic and **strong** text* 尾巴',
            '# 标题内容\u3000###  ',
            '  ## Heading title ###\t',
            'line one  \n line two\nfinal line',
            'line one\t  \n\tline two\\\n  end',
            'escaped \\*characters\\* and &amp; more',
            'A [**nested** link](foo) and ![a **bold** image](bar)',
            'before [named][ref] and [^identifier]',
            'email@localhost hello www.example.test and https://example.org',
            'literal `<div>` and <span>hello _nested_ text</span>',
            'see :smile: and ~~deleted~~, ==marked== {+added+} [-old-]',
            'math $a+b$ or \\(a+b\\), 2^exponent^ and H~subscript~',
            '\uD800left and right\uDFFF',
            `${'a'.repeat(256)}😀 **中文段落** small`,
        ];
        const labels = new Map([['ref', { href: 'target', title: 'example' }]]);
        for (const enabled of [true, false]) {
            const options = {
                cjkEmphasis: enabled,
                superSubScript: enabled,
                footnote: enabled,
                texMathDollars: enabled,
                texMathGfm: enabled,
                texMathSingleBackslash: enabled,
                texMathDoubleBackslash: enabled,
                highlightSyntax: enabled,
                inlineDiff: enabled,
            };
            for (const profile of ['paragraph', 'inline', 'atx-heading', 'table-cell'] as const) {
                for (const source of inputs) {
                    const reference = original(() => parseInline(source, { profile, labels, options }));
                    const current = parseInline(source, { profile, labels, options });
                    expect(current, source).toEqual(reference);
                    for (const token of current) {
                        expect(token.parent).toBe(current);
                        expect(source.slice(token.range.start, token.range.end)).toBe(token.raw);
                    }
                }
            }
        }
    });

    it('matches the full parser and round trip for every accepted fixture with extensions on and off', () => {
        const examples: ISpecExample[] = [...cms.tests, ...gfmExamples];
        const inputs = [
            ...examples.map(example => example.markdown),
            '\n# 标题 ###  \n📝 a  \n文\n\n\n## 二\n尾\n',
            'a\n#\nb\n###### c',
            'Mixed **strong** [link](url)\ncontinued\n\n第二段',
            '文📝  \n\n文字\n',
            '标题\n===\n\n段落\n---\n\n***\n',
            'Heading\n---\n\n```js\n\nfoo()\n\n```',
            '# code\n\n~~~~rust\nlet title = "📝";\n~~~~\n\n___',
            '~~~mermaid\ngraph TD\nA-->B\n~~~',
            '```\n```',
            '# 📔\nplain\n# repeated\n# repeated\n',
        ];
        expect(rustBlockSpans(inputs.at(-1)!)).toBeDefined();
        const accepted = inputs.filter(markdown => rustBlockSpans(markdown));
        expect(accepted.length).toBeGreaterThan(500);
        for (const enabled of [true, false]) {
            const options = {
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
            const parser = new MarkdownToState(options);
            const compatible = inputs.filter(markdown => rustBlockSpans(markdown, options));
            expect(compatible.length).toBeGreaterThanOrEqual(accepted.length);
            const reference = original(() => compatible.map(markdown => parser.generate(markdown)));
            for (const [i, markdown] of compatible.entries()) {
                const spans = rustBlockSpans(markdown, options)!;
                const state = stateFromBlockSpans(markdown, spans, enabled);
                expect(state, markdown).toEqual(reference[i]);
                expect(parser.generate(markdown)).toEqual(reference[i]);
                expect(new ExportMarkdown().generate(state!)).toBe(new ExportMarkdown().generate(reference[i]));
            }
        }
    });

    it('preserves each intermediate edit as unfinished syntax enters and leaves the full parser', () => {
        const options = { footnote: true, githubAlerts: true, texMathGfm: true };
        const parser = new MarkdownToState(options);
        const snapshot = (source: string) => {
            const state = parser.generate(source);
            const markdown = new ExportMarkdown().generate(state);
            return { state, markdown, ...analyzeText(markdown) };
        };

        for (const block of [
            '- [x] 写作📝\n  1. **复核**',
            '> [!TIP]\n> 中文提示',
            '| 甲 | 乙 |\n| :- | -: |\n| a\\|b | 记录 |',
            '```math\nx^2\n```',
            '[id]: https://example.org',
        ]) {
            const source = '# 草稿\n\n';
            let deferred = false;
            // Simulate code-unit edits, including an incomplete surrogate.
            for (let i = 0; i <= block.length; i++) {
                const text = source + block.slice(0, i);
                if (!rustBlockSpans(text, options))
                    deferred = true;
                const expected = original(() => snapshot(text));
                expect(snapshot(text), text).toEqual(expected);
            }
            expect(deferred, block).toBe(true);
            expect(rustBlockSpans(source + block, options), block).toBeDefined();
        }
    });

    it('retains escapes, code indentation, HTML boundaries and raw reference paragraphs', () => {
        const samples = [
            '#not-a-heading\n\n####### This is text',
            '\\*escaped\\* and \\_literal\\_\n\\# no heading',
            '    a\n        more  \n\n    📝',
            '* * *',
            '** *',
            '_ _ _',
            '   - - -  - --   --- --- ----',
            '[a]: https://example.org\n[b]: http://localhost/',
            '[link][a] and [ref][b]',
            '<u>underlined</u> and <sup>2</sup>',
            '<p align="center"><b>title</b></p>',
            '<div>\n*text*\n</div>',
        ];
        const parser = new MarkdownToState();
        for (const markdown of [...samples, samples.join('\n\n')]) {
            const expected = original(() => parser.generate(markdown));
            const spans = rustBlockSpans(markdown);
            expect(spans, markdown).toBeDefined();
            expect(stateFromBlockSpans(markdown, spans!), markdown).toEqual(expected);
            expect(new ExportMarkdown().generate(parser.generate(markdown))).toBe(new ExportMarkdown().generate(expected));
        }
        for (const markdown of ['    a\nb', '<pre>raw</pre>', '[a]: https://example.org\n  "title"', '[^a]: https://example.org']) {
            expect(rustBlockSpans(markdown), markdown).toBeUndefined();
            expect(parser.generate(markdown)).toEqual(original(() => parser.generate(markdown)));
        }
    });

    it('rechecks the active syntax options for each document and keeps the same Markdown', () => {
        const examples = [
            ['frontMatter', '---\ntitle: 示例 📝\n---\n\nIntro'],
            ['frontMatter', '+++\ntitle="abc"\n+++\n'],
            ['frontMatter', ';;;\n{}\n;;;\n'],
            ['frontMatter', '{\n"x":1\n}\n'],
            ['texMathDollars', '$$\n x \n$$'],
            ['texMathGfm', '``` math \nx\n```'],
            ['githubAlerts', '> [!TIP]\n> **good**'],
            ['githubAlerts', '> [!TIP]\n> > nested'],
            ['multilineBlockquote', '>>>\nline\nmore\n>>>'],
        ] as const;
        for (const [key, markdown] of examples) {
            for (const enabled of [true, false, true]) {
                const options = { [key]: enabled };
                const parser = new MarkdownToState(options);
                const reference = original(() => parser.generate(markdown));
                const spans = rustBlockSpans(markdown, options);
                if (enabled) {
                    expect(spans, markdown).toBeDefined();
                    expect(stateFromBlockSpans(markdown, spans!), markdown).toEqual(reference);
                }
                else {
                    expect(spans, markdown).toBeUndefined();
                }
                const state = parser.generate(markdown);
                expect(state, markdown).toEqual(reference);
                expect(new ExportMarkdown().generate(state)).toBe(new ExportMarkdown().generate(reference));
            }
        }
    });

    it('falls back for the whole document if any block can depend on syntax options', () => {
        for (const block of [
            '---   ',
            '1. x',
            'IV) item',
            '> [!NOTE]',
            '~~~',
            '<div>',
            '[ref]: target',
            '| :-- | --: |',
            '    indent',
            '[^note]: x',
            '$$',
            '\\[',
            'x\ty',
            'a\rb',
        ]) {
            const text = `# heading\n\nbefore\n${block}\n\nafter`;
            expect(rustBlockSpans(text), block).toBeUndefined();
        }
    });

    it('preserves list runs, source numbers, quoted paragraphs and aligned table cells', () => {
        const samples = [
            '- one\n- [x] 中文\n- [ ] 📝 unfinished\n- last',
            '* first\n\n* second\n\n* [X] third',
            '+ a\n+ b\n\n- c',
            '007. hello\n020. [x] now\n010. [ ] later\n999. last',
            '0) start\n\n4) next\n\n6) [X] done',
            '> text\n> continuation\n>\n> 下一段',
            '> first\n>\n> > nested quote\n> > second line',
            '- nested\n  - two',
            '1. Eat a carrot.\n2. Find an application:\n   - New\n   - Open\n   - Save\n3. Profit.',
            '- Outer bullet\n- Container item:\n  1. First step\n  2. Second step\n  3. Third step\n- Trailing bullet',
            '1. head\n   - child\n     - [x] 叶子📝\n2. tail',
            '| a | b |\n|--|--|\n| a\\|b | b |',
            '| First \\| Header | Second |\n| :--- | ---: |\n| `a\\|b` | c \\| d |',
            '| a | b | c | d |\n|---|:---|--:|:-:|\n|| 📝 | **strong** | `code` |',
            '| 单列 |\n|:--:|',
            '**bold** text\n[link](a)\n\n- `code`\n- *abc*\n\n> ![pic](path)\n\n| a |\n|---|\n| C:\\data |',
        ];
        const parser = new MarkdownToState({ githubAlerts: true, fancyLists: true });
        for (const markdown of [...samples, ['# 标题', ...samples, '尾段'].join('\n\n')]) {
            const expected = original(() => parser.generate(markdown));
            const spans = rustBlockSpans(markdown);
            expect(spans, markdown).toBeDefined();
            const decoded = stateFromBlockSpans(markdown, spans!);
            expect(decoded, markdown).toEqual(expected);
            expect(parser.generate(markdown)).toEqual(expected);
            expect(new ExportMarkdown().generate(decoded!)).toBe(new ExportMarkdown().generate(expected));
        }
        for (const markdown of [
            '- nested\n  2. continuation',
            '- nested\n   - too far',
            '- nested\n\n  - ambiguous blank',
            '- item\nlazy continuation',
            '> [!TIP]\n> alert',
            '> text\n> > nested',
            '> > nested\n> lazy',
            '| a | b |\n|--|--|\n| a\\\\|b | b |',
            '| a | b |\n|--|--|\n| missing |',
        ]) {
            expect(rustBlockSpans(markdown), markdown).toBeUndefined();
            expect(parser.generate(markdown)).toEqual(original(() => parser.generate(markdown)));
        }
    });

    it('requires an intact child index before accepting a list or table', () => {
        for (const markdown of ['- first\n- [X] second', '1. title\n   - child\n   - item\n2. tail', '| a | b |\n| --- | --- |\n| c | d |']) {
            const spans = rustBlockSpans(markdown)!.slice();
            expect(stateFromBlockSpans(markdown, spans)).toBeDefined();
            for (let i = 3; i < spans.length; i += 3) {
                expect(stateFromBlockSpans(markdown, spans.slice(0, i))).toBeUndefined();
                for (const slot of [i, i + 1, i + 2]) {
                    const invalid = spans.slice();
                    invalid[slot] = 0xFFFFFFFF;
                    expect(stateFromBlockSpans(markdown, invalid)).toBeUndefined();
                }
            }
        }
    });

    it('rejects partial, overlapping or misaligned block spans', () => {
        const text = 'ab\n\ncd';
        for (const spans of [
            [],
            [0, 1],
            [0, 0, 0],
            [0, 2, 0],
            [0, 6, 0],
            [0, 2, 0, 1, 6, 0],
            [0, 2, 0, 4, 7, 0],
            [0, 2, 0, 4, 6, 7],
            [0, 2, 0, 4, 6, 2],
        ]) {
            expect(stateFromBlockSpans(text, Uint32Array.from(spans))).toBeUndefined();
        }
    });
});
