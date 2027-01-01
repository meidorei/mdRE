import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stateFromBlockSpans } from '../../src/state/blockSpans';
import { MarkdownToState } from '../../src/state/markdownToState';
import ExportMarkdown from '../../src/state/stateToMarkdown';
import { rustBlockSpans } from '../../src/utils/rustText';
import { checkRoundTrip, original } from './reference';

describe('inline markup at block boundaries', () => {
    it('leaves entity decoding and angle addresses to the inline parser', () => {
        const parser = new MarkdownToState();
        const writer = new ExportMarkdown();
        for (const source of [
            '&nbsp; &copy; 📝\n&#35; not a heading\n&#x2D; not a list',
            '&amp; **标题**\n---',
            '&unknown;\n\n&#42; foo\n\n* foo',
            '前文📝\n\n<https://example.org/笔记?a=1&b=2>\n\n末尾',
            '<foo+special@Bar.example.org>',
            '<MAILTO:FOO@BAR.EXAMPLE>\n\n<irc://example.org:2233/notes>',
        ]) {
            const spans = rustBlockSpans(source);
            expect(spans, source).toBeDefined();
            expect(stateFromBlockSpans(source, spans!), source).toEqual(original(() => parser.generate(source)));
            checkRoundTrip(parser, writer, source, source);
        }
    });

    it('keeps HTML, multiline addresses and ambiguous underlines on the full lexer', () => {
        for (const source of [
            '<a href="https://example.org">',
            '<script src="a:b">',
            '<https://example.org>\n---',
            '<foo@bar.example>\ncontinuation',
            '<https://foo\nbar>',
            '<https://foo> <bar@foo.example>',
            '<!--a:b',
            '&amp; | foo\n---',
        ])
            expect(rustBlockSpans(source), source).toBeUndefined();
    });

    it('keeps leading shortcodes verbatim around definitions, headings and containers', () => {
        const parser = new MarkdownToState();
        const writer = new ExportMarkdown();
        for (const source of [
            '[logo]: assets/mdre-icon.png \'mdRE\'\n\n:heart: :smile: :tada:\n\n![图标][logo]',
            ':wave: 📝\n- :+1: OK\n- :-1: no\n# Done',
            '标题\n:smile:\n---',
            '> :unknown_code: text',
            ':one: | :two:\n\n:three:',
        ]) {
            const spans = rustBlockSpans(source);
            expect(spans, source).toBeDefined();
            expect(stateFromBlockSpans(source, spans!), source).toEqual(original(() => parser.generate(source)));
            checkRoundTrip(parser, writer, source, source);
        }
    });

    it('leaves partial shortcodes and colon alignment rows to the full parser', () => {
        const parser = new MarkdownToState();
        for (const source of [':', '::', ':hear', ':bad name:', 'a\n:---:\nb', 'a | b\n:---: | ---\nc | d']) {
            expect(rustBlockSpans(source), source).toBeUndefined();
            expect(parser.generate(source)).toEqual(original(() => parser.generate(source)));
        }
    });
});

describe('adjacent blocks in explicit quotes', () => {
    it('preserves heading, paragraph, task and list boundaries without a quoted blank', () => {
        for (const fancyLists of [false, true]) {
            const options = { fancyLists, githubAlerts: true, footnote: true };
            const parser = new MarkdownToState(options);
            const writer = new ExportMarkdown({ fancyLists });
            for (const source of [
                '> # title',
                '> ## 计划📝\n> 正文',
                '> 正文\n> 续行\n> - [x] 检查\n>   - 复核\n> - [ ] 交付\n> ## 完成',
                '> 一\n> 1) 甲📝\n> 2) 乙\n> ### 二\n> 正文',
                '> - 甲\n> + 乙\n> # 结束',
                '> ## 标题\n> 3. 甲\n> 4. 乙\n> ### 末尾',
                '> [!NOTE]\n> 说明\n> - 甲\n> - 乙',
                '> [!TIP]\n>\n> 说明📝',
                '> [!WARNING]\n>\n> 2. 后续\n> 3. 末尾',
                '> [!CAUTION]\n>\n> ## 检查\n> 正文\n> - 甲\n> - 乙',
            ]) {
                const spans = rustBlockSpans(source, options);
                expect(spans, source).toBeDefined();
                expect(stateFromBlockSpans(source, spans!), source).toEqual(original(() => parser.generate(source)));
                checkRoundTrip(parser, writer, source, source);
            }
        }
    });

    it('leaves ambiguous interruptions and incomplete markers to the lexer', () => {
        const options = { githubAlerts: true };
        const parser = new MarkdownToState(options);
        for (const source of [
            '> one\n> 2. two',
            '> one\n> 01) two',
            '> one\n> -',
            '> one\n> > nested',
            '> [!NOTE]\n> 2. two',
            '> [!TIP]\n>',
            '> [!TIP]\n>\n>\n> text',
            '> # title\n> - one\noutside',
            '> > nested\n> # title',
        ]) {
            expect(rustBlockSpans(source, options), source).toBeUndefined();
            expect(parser.generate(source)).toEqual(original(() => parser.generate(source)));
        }
    });

    it('rejects stale quote boundaries before publishing any part of the index', () => {
        for (const [source, changed] of [
            ['> text\n> 1. one', '> text\n> 2. one'],
            ['> - one\n> + two', '> - one\n> - two'],
            ['> # one\n> two', '> # one\n  two'],
            ['> [!NOTE]\n> 1. one', '> [!NOTE]\n> 2. one'],
            ['> [!NOTE]\n>\n> two', '> [!NOTE]\n \n> two'],
        ]) {
            const spans = rustBlockSpans(source, { githubAlerts: true });
            expect(spans, source).toBeDefined();
            expect(stateFromBlockSpans(changed, spans!), changed).toBeUndefined();
        }
    });
});

describe('list boundaries in the Rust block index', () => {
    const afterItemQuote = [
        '- > 摘录📝\n  > 引文续行\n\n  回到正文\n- 结束',
        '1. 背景\n   > 首条📝\n\n   分析\n   > 次条\n\n   结论\n2. 后续',
        '- [x] 计划\n  > 前提\n\n  复核📝\n- [ ] 执行',
        '> - 工作\n>   - 子项\n>     > 依据📝\n>\n>     说明\n> - 完成',
    ];

    it.each([false, true])('keeps explicit quotes in list items with fancyLists=%s', (fancyLists) => {
        const options = { fancyLists, footnote: true, githubAlerts: true };
        const parser = new MarkdownToState(options);
        for (const source of [
            '* foo\n\n  > This is a blockquote\n  > inside a list item.\n\n* bar',
            '- 甲📝\n  > 乙\n  > 丙📝\n- 丁',
            '1. > a\n   > b\n2. end',
            '12. 计划\n\t> 记录📝\n\t> 评审\n13. 完成',
            '- [x] 任务\n  > 说明\n  > **细节**\n- [ ] 复核',
            '- parent\n  - child\n    > quote\n\n  tail\n- last',
            '- start\n\n  more\n  > quote\n- end',
            '> - first\n>   > quote\n>   > more\n> - last',
            '> [!NOTE]\n> - 任务\n>\n>   > 说明📝\n> - 结束',
            ...afterItemQuote,
            '- > a\n\n  b',
            '12. 说明\n\t> 目录\n\t> 续行\n\n\t内容📝\n13. 末尾',
            '- a\n  - b\n    > c\n\n    d\n\n  e\n- f',
            '- a\n  > hello\n\n  b\n  - sub\n- end',
            '- > a\n\n  b\n  > c\n\n  d\n  continued\n\n  end',
            '> [!NOTE]\n> - > 备注\n>\n>   解释📝\n> - 结束',
        ]) {
            const spans = rustBlockSpans(source, options);
            expect(spans, source).toBeDefined();
            expect(stateFromBlockSpans(source, spans!), source).toEqual(original(() => parser.generate(source)));
            for (const listIndentation of [1, 2, 3, 4, 'dfm', 'tab'])
                checkRoundTrip(parser, new ExportMarkdown({ listIndentation, fancyLists }), source, source);
        }
    });

    it('rejects incomplete or ambiguous item quotes and stale quotation markers', () => {
        for (const input of [
            '- a\n > b',
            '- a\n  > b\n  lazy',
            '- a\n  > b\n  >',
            '- a\n  > b\n\n  > c',
            '- > a\n  unmarked',
            '- > a\n\n   extra indent',
            '- > a\n\n  # heading',
            '- a\n  > b\n\n  - child',
            '- a\n  > b\n\n  ~~~\n  text\n  ~~~',
            '- a\n  > # title',
            '- a\n  > [!NOTE]\n  > b',
            '- a\n  > - nested',
            '- a\n  > > nested',
            '- > a\n    > b',
        ]) {
            expect(rustBlockSpans(input), input).toBeUndefined();
        }
        for (const [source, changed] of [
            ['- a\n  > b', '- a\n  - b'],
            ['- a\n  > b', '- a\n x> b'],
            ['- a\n  > b', '- a\n  >  '],
            ['- a\n  > b\n  > c', '- a\n  > b\n  + c'],
            ['- a\n  > b\n  > c', '- a\n  > b\n\t > c'],
            ['- > a\n  > b', '- > a\n  >\tb'],
            ['> - a\n>   > b', '> - a\n    > b'],
        ]) {
            const spans = rustBlockSpans(source);
            expect(spans, source).toBeDefined();
            expect(stateFromBlockSpans(changed, spans!), changed).toBeUndefined();
        }
        const source = '- foo\n  > hello\n  > world\n- end';
        const spans = rustBlockSpans(source)!.slice();
        expect(stateFromBlockSpans(source, spans.filter((_, index) => index < 6 || index >= 9))).toBeUndefined();
        const wrap = spans.slice();
        wrap[8] = 22; // A quoted line cannot become a soft wrap of "foo".
        expect(stateFromBlockSpans(source, wrap)).toBeUndefined();
        spans[2] = 12;
        expect(stateFromBlockSpans(source, spans)).toBeUndefined();
    });

    it('requires a blank line to leave a quote and resume the item paragraph', () => {
        const source = '- > 甲📝\n  > 乙\n\n  后文\n\n- 末';
        const index = rustBlockSpans(source);
        expect(index).toBeDefined();
        const spans = index!.slice();
        expect([spans[2], spans[5], spans[8], spans[11]]).toEqual([12, 3, 32, 31]);
        const gap = source.indexOf('\n\n');
        // Keep the list loose between siblings and realign every range. The
        // missing inner blank alone makes the paragraph a lazy quote line.
        const adjacent = source.slice(0, gap) + source.slice(gap + 1);
        const realigned = spans.map((value, i) => i % 3 !== 2 && value > gap ? value - 1 : value);
        expect(rustBlockSpans(adjacent)).toBeUndefined();
        expect(stateFromBlockSpans(adjacent, realigned)).toBeUndefined();
        for (const changed of [' >后文', '   后', '  # ', '  - ', '\t 后文'])
            expect(stateFromBlockSpans(source.replace('  后文', changed), spans), changed).toBeUndefined();
        for (const [i, kind] of [[5, 0], [8, 31], [11, 22], [11, 32]]) {
            const wrong = spans.slice();
            wrong[i] = kind;
            expect(stateFromBlockSpans(source, wrong)).toBeUndefined();
        }
    });

    it.each([false, true])('keeps separate paragraphs inside their list item with fancyLists=%s', (fancyLists) => {
        const options = { fancyLists, footnote: true, githubAlerts: true };
        const parser = new MarkdownToState(options);
        for (const source of [
            '- a\n\n  b',
            '- 甲📝\n  续行\n\n  第二段\n  续行二\n\n  第三段\n- 乙',
            '12. [x] 已完成\n\n    细节📝\n13. [ ] 下一步',
            '- a\n\n  b\n  - child\n- next',
            '- parent\n  - child\n\n    details\n  - child two\n- tail',
            '- parent\n  - child\n\n  back to parent\n  more\n- tail',
            '- start\n  - one\n    - two\n\n  end\n\n  - three\n- last',
            '-\n  first\n\n  second\n- next',
            '12. start\n\t\n\t正文📝\n\tmore\n13. last',
            '> 12. 甲\n>\n>     详情📝\n>\n>     记录\n> 13. 乙\n> 14. 丙',
            '> [!NOTE]\n> - [x] 任务\n>\n>   详情📝\n>   续行\n> - [ ] 收尾',
            '> ## 计划\n> - 父项\n>   - 子项\n>\n>   回到父项\n> - 乙',
        ]) {
            const spans = rustBlockSpans(source, options);
            expect(spans, source).toBeDefined();
            expect(stateFromBlockSpans(source, spans!), source).toEqual(original(() => parser.generate(source)));
            for (const listIndentation of [1, 2, 3, 4, 'dfm', 'tab'])
                checkRoundTrip(parser, new ExportMarkdown({ listIndentation, fancyLists }), source, source);
        }
    });

    it('requires an aligned nonempty paragraph, its complete gap and the correct loose parent', () => {
        // This blank now introduces a distinct heading, never a paragraph.
        expect(rustBlockSpans('- a\n\n  # title')).toEqual(new Uint32Array([0, 14, 12, 2, 3, 0, 7, 14, 34]));
        expect(rustBlockSpans('- > a\n\n  b')).toEqual(new Uint32Array([0, 10, 12, 4, 5, 3, 9, 10, 31]));
        for (const input of [
            '- a\n\n b',
            '- a\n\n   b',
            '- a\n\n      code',
            '-\n\n  b',
            '- a\n\n   # title',
            '- > a\n\n b',
            '- a\n  - b\n  c',
            '- a\n  - b\n\n   c',
            '> - a\n>\n  b',
        ]) {
            expect(rustBlockSpans(input), input).toBeUndefined();
        }
        for (const [source, changed] of [
            ['- a\n\n  b', '- a\nx  b'],
            ['- a\n\n  b', '- a\n\n xb'],
            ['- a\n\n  x b', '- a\n\n  - b'],
            ['- a\n\n  x b', '- a\n\n  # b'],
            ['> - a\n>\n>   b', '> - a\nx\n>   b'],
            ['> - a\n>\n>   b', '> - a\n>\n    b'],
            ['- a\n  - b\n\n  c', '- a\n  - b\nx  c'],
        ]) {
            const spans = rustBlockSpans(source);
            expect(spans, source).toBeDefined();
            expect(stateFromBlockSpans(changed, spans!), changed).toBeUndefined();
        }
        const source = '- a\n\n  b\n  c';
        const spans = rustBlockSpans(source)!.slice();
        for (let i = 3; i < spans.length; i++) {
            const bad = spans.slice();
            bad[i] = 0xFFFFFFFF;
            expect(stateFromBlockSpans(source, bad)).toBeUndefined();
            expect(stateFromBlockSpans(source, spans.slice(0, i))).toBeUndefined();
        }
        spans[2] = 11; // A tight list cannot contain this paragraph break.
        expect(stateFromBlockSpans(source, spans)).toBeUndefined();
    });

    it('indexes whole list documents, including separators and blank lines before children', () => {
        const file = join(dirname(fileURLToPath(import.meta.url)), '../spec/fixtures/marktext-round-trip/common/Lists.md');
        const lists = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
        const sections = lists.trim().split('\n\n---\n\n');
        expect(sections).toHaveLength(17);
        for (const fancyLists of [false, true]) {
            const options = { fancyLists, footnote: fancyLists, githubAlerts: true };
            const parser = new MarkdownToState(options);
            const writer = new ExportMarkdown({ listIndentation: 1, fancyLists });
            for (const source of [lists, ...sections]) {
                const spans = rustBlockSpans(source, options);
                expect(spans, source).toBeDefined();
                expect(stateFromBlockSpans(source, spans!), source).toEqual(original(() => parser.generate(source)));
                checkRoundTrip(parser, writer, source, source);
            }
        }
    });

    it('decodes the full 10k-paragraph inputs timed in the desktop indentation and quote benchmarks', () => {
        // Timing itself must not install a WebAssembly probe. Exercise the
        // consumer here too, so an index rejected by TS cannot pass silently.
        const lines = Array.from({ length: 10000 }, (_, i) => `paragraph ${i}`);
        const parser = new MarkdownToState();
        for (const replacement of [
            '- 甲📝\n\t- 子项\n\t  - 末级\n- 乙',
            '- first\n-\n  今天📝\n  inner\n- last',
            '1. 甲\n   \n   - 子项\n   - 同级\n2. 乙',
            '正文📝\n- 甲\n- 乙\n# 结束',
            '> ## 计划📝\n> 正文',
            '> - 甲\n> + 乙\n> # 结束',
            '> 正文\n> 1. 甲\n> 2. 乙\n> ## 完成',
            '> ## 检查\n> 正文\n> - 甲\n>   - 子项\n> - 乙',
            '- 项目📝\n\n  补充说明\n  第二行',
            '- [x] 发布\n\n  说明📝\n- [ ] 复核',
            '- 计划\n  - 任务\n\n    细节📝\n- 结束',
            '> 12. 甲\n>\n>     详情📝\n>\n>     记录\n> 13. 乙\n> 14. 丙',
            '1. > 复核📝\n   > 保留原文\n2. 结束',
            '* foo\n\n  > This is a blockquote\n  > inside a list item.\n\n* bar',
            '- [x] 核对\n  > 结论📝\n- [ ] 提交\n  > 草稿',
            '> - 介绍\n>   > 一\n>   > 二📝\n> - 摘要\n>   > 三\n> - 结束',
            '- ```text\n  项首📝\n  ```\n- 完成',
            '- Run the tests:\n  ```sh\n  pnpm test\n  ```\n- Done',
            '- [x] 检查\n  ~~~~txt\n    记录📝  \n  ~~~~\n  结束\n- [ ] 复查',
            '> - 说明\n>   - 执行\n>     ```sh\n>     echo 📝\n>     ```\n>     复核\n> - 结束',
            '- ## 审阅📝\n- 结束',
            '- Intro\n  ## Sub\n- Next',
            '- [x] 任务\n  ### 细节 ###\n  说明📝\n- [ ] 下一项',
            '> - 计划\n>   - 执行\n>     #### 结果📝\n>     复核\n> - 归档',
            ...afterItemQuote,
        ]) {
            lines[5000] = replacement;
            const source = lines.join('\n\n');
            const spans = rustBlockSpans(source);
            expect(spans, replacement).toBeDefined();
            expect(stateFromBlockSpans(source, spans!), replacement).toEqual(original(() => parser.generate(source)));
        }
    });

    it('keeps physical list columns separate from UTF-16 offsets and task prefixes', () => {
        const inputs = [
            '- a\n\t\n- b',
            '- a\n   - nested',
            '- a\n\n  - nested',
            '- nested\n\n  - ambiguous blank',
            '- one\n+  two',
            '1. x\n2)  y',
            '- a\n- \n  line',
            '📝\n\n12.\n\t正文\n\t续行\n13. 末尾',
            '1. 甲\n   \n   - 子项\n   - 同级\n2. 乙',
            '- 甲📝\n\t- 子项\n\t  - 末级\n- 乙',
            '-\t[ ] parent\n\t- [x] child 📝\n\t  next\n-\t[X] 末尾',
            '- parent\n\t-\tchild\n\t  continuation\n\t-\tlast\n- tail',
            '12. [x] 📝\n\t续行\n\t- child\n\t  末尾\n13. next',
            '1.  parent\n \t- child\n \t  续行\n \t\n\t- next',
            '- a\n  - first\n  -\n\t文\n  - late\n- z',
            '- a\n  -\tb\n  - c',
            '- a\n  - b\n  -',
            '-\tb\n-',
            '正文📝\n- 甲\n\t- 子项\n\t  - 末级\n-\n  续写\n- 乙\n# 结束\n\n1. 开始\n   \n   - 左\n   - 右\n2. 末尾\n',
        ];
        for (const fancyLists of [false, true]) {
            const options = { fancyLists, footnote: fancyLists, githubAlerts: true };
            const parser = new MarkdownToState(options);
            for (const source of inputs) {
                const spans = rustBlockSpans(source, options);
                expect(spans, source).toBeDefined();
                expect(stateFromBlockSpans(source, spans!), source).toEqual(original(() => parser.generate(source)));
                for (const listIndentation of [1, 2, 3, 4, 'dfm', 'tab'])
                    checkRoundTrip(parser, new ExportMarkdown({ listIndentation, fancyLists }), source, source);
            }
        }
    });

    it('defers ambiguous indentation and preserves code tabs in the full lexer', () => {
        const parser = new MarkdownToState();
        for (const source of [
            '- a\n\t~~~python\n\t\tpass\n\t~~~',
            '- a\n\n\t\tpass',
            '-     code',
            '- a\n  - b\n   - ambiguous',
            '-\n [x] task',
            '- \n  [x] text\n- b',
            '-\n\n  text',
            '- a\n\t- b\n  - c',
            '- body\ttext\n- next',
            '- a\n  - b\n\t\t- c',
            '- a\n  -\n\t文\n  - late\n- z',
            '-    a\nb\n- c',
            '-\t [x] 文字📝\n正文\n- tail',
            '- a\n  -\tb\n  -',
            '12. 📝\n\t-\tchild\n\t- \n\t  more',
            '- a\n  - b\n\t-\tc\n\t-\t',
        ]) {
            const text = ['前言', source, '结尾'].join('\n\n');
            expect(rustBlockSpans(text), text).toBeUndefined();
            expect(parser.generate(text), text).toEqual(original(() => parser.generate(text)));
        }
    });

    it.each([false, true])('agrees with the full parser before and after saving with fancyLists=%s', (fancyLists) => {
        const options = { fancyLists, footnote: true, githubAlerts: true };
        const parser = new MarkdownToState(options);
        const writer = new ExportMarkdown({ fancyLists });
        for (const text of [
            'text\n1. a',
            '# heading\n\nbefore\n1. x\n\nafter',
            '正文📝\n- 甲\n- 乙\n# 结束',
            '- first\n\nparagraph\n- second',
            'intro\n1) [x] 渲染\n2) 完成\n***',
            'intro\n* item\n---\nafter',
            'intro\n+ item\n___\n# 标题',
            '# 标题📝\n2. second\n3. third',
            '标题\n---\n\n- first\n---\n- second',
            '正文[^a]\n- item\n---\n1. next\n\n[^a]: 注释',
            '[head](url) and $a+b$\n- [x] 完成\n***\n- 另一项',
            '1. one\n\n<!-- -->\n\n1. two',
            '<!-- Strange indentation -->\n\n1. one',
            '-one\n\n2.two\n\n+中文\n\n1)no space',
        ]) {
            const spans = rustBlockSpans(text, options);
            expect(spans, text).toBeDefined();
            expect(stateFromBlockSpans(text, spans!), text).toEqual(original(() => parser.generate(text)));
            checkRoundTrip(parser, writer, text, text);
        }
    });

    it('does not accept an empty marker, a non-one number or a malformed comment as a block boundary', () => {
        const parser = new MarkdownToState({ fancyLists: true });
        for (const text of [
            'intro\n2. second',
            'intro\n01. first',
            'intro\n1. ',
            'intro\n*',
            'intro\n+ ',
            'intro\n-\ttext\n---',
            'intro\n---\n- list',
            '- a\n--',
            '- a\n=',
            '- a\n\n<!-- open',
            '- a\n\n<!-- --> tail',
        ]) {
            expect(rustBlockSpans(text), text).toBeUndefined();
            expect(parser.generate(text), text).toEqual(original(() => parser.generate(text)));
        }
        const index = rustBlockSpans('📝\n1. a')!.slice();
        expect(stateFromBlockSpans('📝\n2. a', index)).toBeUndefined();
        expect(stateFromBlockSpans('📝\n1.  ', index)).toBeUndefined();
        const comment = rustBlockSpans('- a\n\n<!-- -->\n\n- b')!.slice();
        expect(stateFromBlockSpans('- a\n\n<!-- ->>\n\n- b', comment)).toBeUndefined();
    });

    it('does not let a nearby list admit tabs outside its own extent', () => {
        for (const other of [
            'a\tb',
            '# a\tb',
            '    a\tb',
            '<!-- a\tb -->',
            '> - a\tb',
            '| a\tb |\n| --- |',
            '~~~\n\tcode\n~~~',
            '[^n]: a\tb',
        ]) {
            for (const text of [`📝\n\n- a\n\n${other}`, `${other}\n\n- a\n\n📝`])
                expect(rustBlockSpans(text, { footnote: true }), text).toBeUndefined();
        }
    });
});
