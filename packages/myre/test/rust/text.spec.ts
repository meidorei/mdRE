import type { ISpecExample } from '../spec/runner';
// @ts-expect-error commonmark-spec is plain CommonJS without declarations
import cms from 'commonmark-spec';
import { describe, expect, it } from 'vitest';
import { CodeSpanScanner } from '../../src/inline/parser/codeSpan';
import { parseInline } from '../../src/inline/parser/lexer';
import { stateFromBlockSpans } from '../../src/state/blockSpans';
import { MarkdownToState } from '../../src/state/markdownToState';
import ExportMarkdown from '../../src/state/stateToMarkdown';
import { rustBackticks, rustBlockSpans, rustContentKey, rustFenceWidth, rustInlineRuns, rustMeasure } from '../../src/utils/rustText';
import { analyzeText, hashContent, wordCount } from '../../src/utils/text';
import gfmExamples from '../spec/fixtures/gfm-spec-0.29-gfm.json';
import { checkRoundTrip, original } from './reference';

function alertBoundaryInputs(): string[] {
    const inputs: string[] = [];
    for (const marker of ['0.', '1.', '1)', '2.', '2)', '01.', '12.', '-', '*', '+']) {
        const indent = ' '.repeat(marker.length + 1);
        for (const first of ['', 'x', '> q', '[x] y', '# h', '[id]: note']) {
            for (const line of ['-', '- ', '---', '***', '___', '==']) {
                for (const gap of ['', '>\n']) {
                    for (const pad of ['', indent])
                        inputs.push(`> [!NOTE]\n${gap}> ${marker} ${first}\n> ${pad}${line}\n>\n> ${indent}body\n`);
                }
            }
        }
    }
    for (const prefix of ['> ', '> > ', '> > > ']) {
        const blank = `${prefix.trimEnd()}\n`;
        for (const first of ['# title', 'para', '+ a', '1. a', '[^abc]:', '> q', '---']) {
            for (const gap of ['', blank]) {
                for (const tail of ['', `${blank}${prefix}text\n`, `${blank}${prefix}- item\n`])
                    inputs.push(`${prefix}${first}\n${gap}${prefix}\r\n${tail}`);
            }
        }
    }
    return inputs;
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
        expect(rustFenceWidth(text, '~')).toBeUndefined();
        expect(analyzeText(text)).toEqual(original(() => analyzeText(text)));
        expect(rustMeasure('next', true)).toBeDefined();
    });

    it('computes the shortest safe code fence without changing its contents or source style', () => {
        const writer = new ExportMarkdown();
        for (const fenceChar of ['`', '~'] as const) {
            const four = fenceChar.repeat(4);
            for (const [text, width] of [
                [`line\n${four}\nline`, 5],
                [`\uFEFF${four}\u3000\n📝`, 5],
                [`\u0085${four}\n${four}x\n${four} ${four}`, 3],
                [`${'a'.repeat(256)}\n${four}\r\n\t`, 5],
                [`\uD800\n${four}\n\uDFFF`, 5],
            ] as const) {
                expect(rustFenceWidth(text, fenceChar)).toBe(width);
                for (const fenceLength of [3, 8]) {
                    const meta = { type: 'fenced', lang: 'ts', fenceChar, fenceLength };
                    const block = { name: 'code-block' as const, text, meta };
                    const marker = fenceChar.repeat(Math.max(width, fenceLength));
                    expect(writer.generate([block])).toBe(`${marker}ts\n${text}\n${marker}\n`);
                    expect(writer.generate([block])).toBe(original(() => writer.generate([block])));
                }
            }
        }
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
            '- [ ] 多行📝\n  续行\n  - child\n    末行',
            '> ## 说明\n>\n> - item\n>   续行',
            '[^a]: 前文\n    续行\n\n    后文\n[^二]: 📝',
            '> [!TIP]\n> 中文提示',
            '| 甲 | 乙 |\n| :- | -: |\n| a\\|b | 记录 |',
            '```math\nx^2\n```',
            '[id]: https://example.org',
            '[说明]: ../笔记.md#示例 "标题 📝"',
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
            ['githubAlerts', '> [!TIP]\n> - first\n>   续行\n> - [x] done'],
            ['githubAlerts', '> [!NOTE]\n> body\n>\n> 2. second\n> 3. third'],
            ['multilineBlockquote', '>>>\nline\nmore\n>>>'],
            ['footnote', 'see [^📝]\n[^📝]: 首行\n    续行\n\n    第二段\n[^b]:\n\n尾'],
            ['footnote', '[^id]:\n    中文\n    **bold**\n[^two]:next'],
            ['footnote', '[^first]:\n[^second]:\n\n# next'],
            ['footnote', '[^id]:\n\n    next\n\n\n    code'],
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

    it('keeps local reference definitions raw, in source order, including duplicate labels', () => {
        const definitions = [
            '[说明]: ../笔记.md#示例 "标题 📝"',
            '[logo]: assets/mdre-icon.png \'mdRE\'',
            '[说明]: ./示例.md \'标题 "A" 📝\'',
            '[empty]: #here \'\'',
            '[local]: ./docs/page.md',
            '[local]: #second "other"',
            '[remote]: https://example.org/a?q=1&b=2 "Title"',
        ];
        const markdown = definitions.join('\n');
        const spans = rustBlockSpans(markdown)!;
        expect(spans).toEqual(Uint32Array.of(0, markdown.length, 20));
        expect(stateFromBlockSpans(markdown, spans)).toEqual(definitions.map(text => ({ name: 'paragraph', text })));
        const parser = new MarkdownToState({ githubAlerts: true, footnote: true });
        expect(parser.generate(markdown)).toEqual(original(() => parser.generate(markdown)));
        checkRoundTrip(parser, new ExportMarkdown(), markdown, 'quoted reference titles');
        for (const text of ['[a]: ../x.md "open', '[a]: ../has spaces.md', '[a]: ../x.md\n    "title"']) {
            expect(rustBlockSpans(text)).toBeUndefined();
            expect(parser.generate(text)).toEqual(original(() => parser.generate(text)));
        }
    });

    it('rejects a stale reference index when the last title becomes ambiguous', () => {
        const prefix = '[a]: a.md "标题 📝"\n[b]: b.md';
        const valid = `${prefix} 'abc'`;
        const spans = rustBlockSpans(valid)?.slice();
        expect(spans).toBeDefined();
        const parser = new MarkdownToState();
        for (const tail of [
            ' \'abc"',
            ' "abc\'',
            ' \'a\'b\'',
            ' \'a\\b\'',
            ' \'a\nb\'',
            ' \'a\tb\'',
            'x\'abc\'',
        ]) {
            const changed = prefix + tail;
            expect(changed.length).toBe(valid.length);
            expect(rustBlockSpans(changed), changed).toBeUndefined();
            expect(stateFromBlockSpans(changed, spans!), changed).toBeUndefined();
            expect(parser.generate(changed)).toEqual(original(() => parser.generate(changed)));
        }
    });

    it('keeps every space in a Setext underline between paragraphs', () => {
        const markdown = '# heading\n\nbefore\n---   \n\nafter';
        const spans = rustBlockSpans(markdown)!;
        expect(spans).toEqual(Uint32Array.of(0, 9, 1, 11, 24, 7, 26, 31, 0));
        expect(stateFromBlockSpans(markdown, spans)).toEqual(original(() => new MarkdownToState().generate(markdown)));
    });

    it('falls back for the whole document if any block can depend on syntax options', () => {
        for (const block of [
            '---   =',
            '2. x',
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
            '- nested\n      - too far',
            '- nested\n\n - ambiguous blank',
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

    it('keeps wrapped lines inside the correct list item before and after task splits', () => {
        for (const markdown of [
            '- first\n  second\n  third\n- next',
            '1) parent\n   before\n   - child\n     续行📝\n2) last',
            '12. [x] 📝\n    续行\n    - child\n      末尾\n13. next',
            '* first\n  **line**\n\n* [X] second\n  [link](path)\n\n* third',
            '# 题\n\n- [ ] 未完成\n  👨‍👩‍👧‍👦\n  - [x] 已完成\n    note\n\n尾',
        ]) {
            const spans = rustBlockSpans(markdown);
            expect(spans, markdown).toBeDefined();
            const decoded = stateFromBlockSpans(markdown, spans!);
            for (const fancyLists of [true, false]) {
                const parser = new MarkdownToState({ fancyLists });
                const reference = original(() => parser.generate(markdown));
                expect(decoded, markdown).toEqual(reference);
                expect(new ExportMarkdown().generate(parser.generate(markdown))).toBe(new ExportMarkdown().generate(reference));
            }
        }
    });

    it('keeps quoted list continuations, literal fences and task tables stable across parser paths', () => {
        const inputs: string[] = [];
        for (const marker of ['a.', '(i)', '2.', '007.', '#.']) {
            for (const prefix of ['> ', '> - > ', '> 1. > ', '> [!NOTE]\n> ']) {
                for (const tail of ['\n> tail', '\n[^b]: end', '\n>    ## 标题\n\n尾', '\n> 1. [x] task', '\n\n    separate code'])
                    inputs.push(`${prefix}${marker} text\n续行 📝${tail}`);
            }
        }
        for (const quote of ['>>>\n\n>>>', '>>>\nline\n>>>', 'text\n\n>>>\n😀\n>>>']) {
            for (const tail of ['\n[^a]: A\n[^b]: B', '\n[a]: /a', '\n    code', '\n\n[^]:B'])
                inputs.push(quote + tail);
        }
        for (const marker of ['-', '1.', '123)']) {
            const indent = ' '.repeat(marker.length + 1);
            for (const header of ['商品', '[x] a', ''])
                inputs.push(`${marker} [x] ${header} | 库存 |\n${indent}| ---- | ---- |\n${indent}| 纸 | 12 |`);
        }

        for (const fancyLists of [true, false]) {
            for (const multilineBlockquote of [true, false]) {
                const parser = new MarkdownToState({ fancyLists, multilineBlockquote, githubAlerts: true, footnote: true });
                const writer = new ExportMarkdown({ fancyLists });
                for (const input of inputs) {
                    const context = JSON.stringify({ fancyLists, multilineBlockquote, input });
                    checkRoundTrip(parser, writer, input, context);
                }
            }
        }
    });

    it.each([1, 2, 3, 4, 'dfm', 'tab'])('keeps alert and quote boundaries with %s list indentation', (listIndentation) => {
        const inputs = alertBoundaryInputs();
        for (const fancyLists of [true, false]) {
            const parser = new MarkdownToState({ fancyLists, multilineBlockquote: true, githubAlerts: true, footnote: true });
            const writer = new ExportMarkdown({ listIndentation, fancyLists });
            for (const input of inputs)
                checkRoundTrip(parser, writer, input, JSON.stringify({ listIndentation, fancyLists, input }));
        }
    });

    it('rejects a partial footnote index and defers a nested body to the entire lexer', () => {
        const options = { footnote: true };
        const text = '[^📝]: first\n    more\n\n    second';
        const spans = rustBlockSpans(text, options)!;
        expect(spans.length).toBe(12);
        for (let i = 3; i < spans.length; i++) {
            const damaged = spans.slice();
            damaged[i] = 0xFFFFFFFF;
            expect(stateFromBlockSpans(text, damaged)).toBeUndefined();
            expect(stateFromBlockSpans(text, spans.slice(0, i))).toBeUndefined();
        }
        const parser = new MarkdownToState(options);
        for (const body of ['- list', '> quote', '## title', 'a\n\n    [^inner]: text', 'first\n    ---']) {
            const markdown = `# title\n\n[^a]: ${body}\n\nsuffix`;
            expect(rustBlockSpans(markdown, options)).toBeUndefined();
            expect(parser.generate(markdown)).toEqual(original(() => parser.generate(markdown)));
        }
    });

    it('preserves section breaks, numbering, and nested lists in explicit quotes', () => {
        const parser = new MarkdownToState({ footnote: true, githubAlerts: true, fancyLists: true });
        for (const markdown of [
            '> ## 标题📝\n>\n> text\n> second\n>\n> - first\n>   more\n>   - inner\n> - last',
            '> 2. second\n> 3. third\n>\n> fourth',
            '> - first\n>\n> - [ ] task\n>   continued\n>\n> - [x] done',
            '- foo\n- > bar\n- baz',
            '1. > 📝\n2. plain',
            '> first\ncontinuation\n> last\n\nend',
            '- [x] first\nsecond\n  third\n- next',
            '- a\n  more\n  - sublist\n\n> text\nsecond\n\n[^n]: footnote',
        ]) {
            const spans = rustBlockSpans(markdown, { footnote: true, githubAlerts: true, fancyLists: true });
            expect(spans, markdown).toBeDefined();
            const expected = original(() => parser.generate(markdown));
            expect(stateFromBlockSpans(markdown, spans!), markdown).toEqual(expected);
            expect(new ExportMarkdown().generate(parser.generate(markdown))).toBe(new ExportMarkdown().generate(expected));
        }
        // The alert marker already starts a paragraph. "2." cannot interrupt it.
        const ambiguous = '> [!NOTE]\n> 2. text\n> 3. more';
        expect(rustBlockSpans(ambiguous, { githubAlerts: true })).toBeUndefined();
        expect(parser.generate(ambiguous)).toEqual(original(() => parser.generate(ambiguous)));
    });

    it('indexes empty and loose list items without moving blanks between levels', () => {
        const inputs = [
            '-',
            '- foo\n- \n- bar',
            '- foo\n-\n- bar',
            '📝\n\n02. a\n03.\n04. \n05. b',
            '- a\n   \n- b',
            '- a\n  - b\n\n  - c\n- d',
            '- a\n  - b\n  \n  - c\n\n- d',
            '- a\n  - b\n    - c\n   \n    - d\n  - e\n- f',
            '> - a\n> - \n> - 📝',
            '> [!NOTE]\n> - a\n>   - b\n>\n>   - c\n> - d',
            '- one\n+ two',
            '1. x\n2) y',
            '- a\n+ b\n* c\n1. d\n2) e',
            '- [x] task\n- b\n+ c\n\n+ d',
        ];
        for (const enabled of [false, true]) {
            const options = { fancyLists: enabled, footnote: enabled, githubAlerts: true };
            const parser = new MarkdownToState(options);
            const writer = new ExportMarkdown({ listIndentation: 1, fancyLists: enabled });
            for (const input of inputs) {
                const spans = rustBlockSpans(input, options);
                expect(spans, input).toBeDefined();
                expect(stateFromBlockSpans(input, spans!), input).toEqual(original(() => parser.generate(input)));
                checkRoundTrip(parser, writer, input, input);
            }
        }
    });

    it('keeps sibling boundaries and empty markers intact through partial edits', () => {
        const parser = new MarkdownToState();
        const writer = new ExportMarkdown();
        for (const input of [
            '- first\n-\n- next\n+ last',
            '1. 📝\n2.\n3. tail',
            '- a\n  - b\n   \n  - c\n- d',
            '-\n\n\n-',
            '- \n  more\n- b',
            '正文📝\n-\t甲\n\t- 子项\n\t  续行\n-\n  末项\n# 结束',
            '1. 甲\n   \n   - 📝\n   - 乙\n2. 丙',
            '- a\n  -',
        ]) {
            for (let i = 0; i <= input.length; i++) {
                const prefix = input.slice(0, i);
                const state = parser.generate(prefix);
                const reference = original(() => parser.generate(prefix));
                expect(state, prefix).toEqual(reference);
                expect(writer.generate(state), prefix).toBe(original(() => writer.generate(reference)));
            }
        }
        expect(rustBlockSpans('-\n\n\n-')).toBeUndefined();
        expect(parser.generate('-\n\n\n-').map(block => block.name)).toEqual(['bullet-list', 'bullet-list']);
    });

    it('rejects forged empty items, blank separators and adjacent equal delimiters', () => {
        const index = (text: string) => rustBlockSpans(text)!.slice();
        expect(stateFromBlockSpans('- a\n- b', index('- a\n+ b'))).toBeUndefined();
        expect(stateFromBlockSpans('- a\n\n- b', index('- a\n\n+ b'))).toBeUndefined();
        expect(stateFromBlockSpans('-\n\n\n-', Uint32Array.of(0, 5, 12, 0, 1, 30, 4, 5, 30))).toBeUndefined();
        expect(stateFromBlockSpans('1. a\n2. b', index('1. a\n2) b'))).toBeUndefined();
        expect(stateFromBlockSpans('- a\nx\n- b', index('- a\n \n- b'))).toBeUndefined();
        expect(stateFromBlockSpans('- a\n+x\n- b', index('- a\n+ \n- b'))).toBeUndefined();
        const nested = '- a\n  - b\n  \n  - c\n- d';
        expect(stateFromBlockSpans(nested.replace('  \n', ' z\n'), index(nested))).toBeUndefined();
        for (const [source, changed] of [
            ['- a\n\t\n- b', '- a\nx\n- b'],
            ['12. a\n\tb', '12. a\n b'],
            ['- a\n\t- b', '- a\n - b'],
            ['-\ta\n\tb', '- a\n\tb'],
            ['-\n  a', '-\n xa'],
            ['- a\n\n  - b', '- a\nx  - b'],
            ['-  a\nb\n- c', '-\t a\nb\n- c'],
            ['- a\n  - b\n  -', '- a\n  -\tb\n  -'],
            ['- p\n  1. c', '- p\n  2. c'],
            ['- abc def', '- [x] def'],
            ['- a b', '- > b'],
        ]) {
            expect(stateFromBlockSpans(changed, index(source)), changed).toBeUndefined();
        }
    });

    it('requires an intact child index before accepting a list or table', () => {
        for (const markdown of [
            '- first\n- [X] second',
            '- a\n-\n- b',
            '- a\n  - b\n  \n  - c\n- d',
            '- 甲📝\n\t- 子项\n\t  - 末级\n- 乙',
            '12.\n\t正文\n\t续行\n13. 末尾',
            '1. 父项\n   \n   - Child\n2. 结束',
            '1. title\n   - child\n   - item\n2. tail',
            '12. title\n    second\n    - child\n      third\n13. tail',
            '> ## title\n>\n> intro\n>\n> - first\n>   more\n>   - child\n> - second',
            '> 1. one\n>\n> 2. two',
            '| a | b |\n| --- | --- |\n| c | d |',
        ]) {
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

    it('defers lazy list lines that expose a block boundary inside the previous line', () => {
        const parser = new MarkdownToState({ footnote: true, fancyLists: true });
        for (const text of [
            '10. list\n    x: \\*\nfoo <!ELEMENT br EMPTY>\nbaz\n10. next',
            '10. list\n    x: \\*\nfoo <!E*NT br EMPTY>\nbaz\n10. next',
            '123456789. **b**\n           ~~a~~\n******foo******\n_(_foo)\n\n123456789. tail',
            '1) ![foo *bar*]\n   abc 中文🎵\na------\n😀\n   abc',
            '1) ![foo*r*]\n   abc 中文🎵\na------\n😀\n   abc',
            '- 😀\n*````\n[q][ref]\n中文',
            '007. [ ] [id](file)\n     **b**\nfoo _____\n[link](\\(foo\\))\n\n007. tail',
            '10. [ ] text\n    <b>hello</b>\nfoo ***\n🔥\n\n# End',
            '10. [ ] text\n    <b>hello</b>\nfoo ***\n🔥\n\n#  End',
            '1) ⏱️word\n   [q][ref]\nfoo <!--> foo -->\nabc\n\nend',
            '- a\n📝***\nnext\n- end',
        ]) {
            expect(rustBlockSpans(text, { footnote: true, fancyLists: true }), text).toBeUndefined();
            expect(parser.generate(text)).toEqual(original(() => parser.generate(text)));
        }
    });
});
