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
