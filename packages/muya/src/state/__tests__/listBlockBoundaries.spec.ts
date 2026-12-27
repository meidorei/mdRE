import type { IBulletListState, ICodeBlockState, TState } from '../types';
import { describe, expect, it } from 'vitest';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

function parse(markdown: string, footnote = false) {
    return new MarkdownToState({
        footnote,
        texMathDollars: false,
        texMathGfm: false,
        frontMatter: false,
    }).generate(markdown);
}

function serialize(states: TState[]) {
    return new ExportMarkdown({ listIndentation: 1 }).generate(states);
}

describe('list block boundaries', () => {
    it.each([
        ['commonmark 321 / gfm 301', '- a\n  > b\n  ```\n  c\n  ```\n- d\n'],
        ['quote followed by heading', '- a\n  > b\n  ## c\n- d\n'],
        ['quote followed by thematic break', '- a\n  > b\n  ---\n- c\n'],
        ['thematic break followed by paragraph', '- a\n  ***\n  b\n- c\n'],
        ['html comment after paragraph', '- a\n  <!-- x -->\n- b\n'],
        ['html comment followed by paragraph', '- <!-- x -->\n  body\n- b\n'],
        ['html script after paragraph', '- a\n  <script>\n  x\n  </script>\n- b\n'],
        ['html type 6 after paragraph', '- a\n  <div>\n  x\n  </div>\n- b\n'],
        ['html comment after quote', '- > a\n  <!-- x -->\n- b\n'],
        ['task item', '- [ ] a\n  ```\n  x\n  ```\n- [x] b\n'],
        ['ordered task item', '1. [ ] a\n   ```\n   x\n   ```\n2. [x] b\n'],
        ['quote container', '> - a\n>   ```\n>   x\n>   ```\n> - b\n'],
        ['nested list', '- outer\n  - a\n    ```\n    x\n    ```\n  - b\n- next\n'],
        ['loose parent', '- outer\n\n  - a\n    ```\n    x\n    ```\n  - b\n\n- next\n'],
        ['loose children in a tight parent', '0. > [x] todo\n   - word\n     \\***\n\n   - [x] A\n'],
        ['nested list then heading', '- - child\n  ## sibling\n- next\n'],
        ['nested list then quote', '- 1. child\n  > sibling\n- next\n'],
        ['nested list then paragraph', '- -    child\n  sibling\n- next\n'],
        ['nested ordered list then paragraph', '- 1.    child\n  sibling\n- next\n'],
        ['empty list then paragraph', '- 1. \n  sibling\n- next\n'],
        ['reference definition then text', '- [a]: /path\n  [label][a]\n- next\n'],
        ['quoted heading then text', '- > # Heading\n  text\n- next\n'],
        ['empty quote then text', '- > \n  text\n- next\n'],
        ['quoted rule then text', '- > ***\n  text\n- next\n'],
        ['quoted HTML then text', '- > <u>\n  text\n- next\n'],
        ['closed quoted fence then text', '- > ```\n  > x\n  > ```\n  text\n- next\n'],
    ])('preserves structure and tightness: %s', (_name, markdown) => {
        const before = parse(markdown);
        const output = serialize(before);
        const after = parse(output);

        expect(output).toBe(markdown);
        expect(after).toEqual(before);
        expect(serialize(after)).toBe(output);
    });

    it.each([
        '[^id]:\n      indented text\n',
        '[^id]:\n      indented text\n\n\n    separate code\n',
        '[^id]: note\n\n\n    separate code\n',
        '[^id]: first\n      second\n    third\n',
        '[^id]: - child\n      continuation\n    - next\n',
        '[^id]: ```\n    \n    ```\n',
        '- paragraph\n  [^a]:\n  [^b]: body\n- next\n',
        '> - b\n>   [^1]:\n>         A\n',
    ])('preserves a footnote body and its following siblings: %j', (markdown) => {
        const before = parse(markdown, true);
        expect(serialize(before)).toBe(markdown);
        expect(parse(serialize(before), true)).toEqual(before);
    });

    it.each([
        ['a nested list', '+ -    * bar\n  after\n  * sibling\n+ next\n'],
        ['HTML in a child list', '1. start\n   *  <div>\n     greeting\n2. end\n'],
        ['a heading followed by a separate paragraph', '-  ### foo\n  outside\n  - next\n'],
        ['separate indented code', '1.    first\n\n    code\n'],
        ['leading spaces in a separate code block', ' -    one\n\n     code\n'],
        ['indented code then unindented text', '1.     indented code\n  rest\n\nend\n'],
        ['separate first line', '-\n   text\n- next\n'],
        ['indented task body', '- [ ] \n        > text\n- next\n'],
        ['definition followed by an empty list', '12) [x]: /url\n    2.\ntext\n12) next\n'],
        ['empty marker before a distinct list', '- \n\n\n- next\n'],
        ['a nested empty quote with a sibling', '- [X] A\n  >>\n  body\n- tail\n'],
        ['a closed quoted paragraph', '- > quoted\n  >\n  outside\n- tail\n'],
        ['a nested list and an HTML block', '- - child\n  <DIV CLASS="foo">\n- next\n'],
        ['an underline after a checkbox', '1. [x] \n   ---\n'],
        ['a literal continuation', '- first\n       > is text\n  * child\n- next\n'],
        ['display math', '- text\n  $$\n  body\n  $$\n  after\n- next\n'],
        ['a GFM table', '- text\n  | a | b |\n  | --- | --- |\n  | 1 | 2 |\n- next\n'],
    ])('keeps the list and its siblings stable with %s', (_name, markdown) => {
        const reader = new MarkdownToState({ texMathDollars: true });
        const before = reader.generate(markdown);
        expect(before[0]).toMatchObject({ meta: { loose: false } });
        const saved = serialize(before);
        expect(reader.generate(saved)).toEqual(before);
        expect(serialize(reader.generate(saved))).toBe(saved);
    });

    it.each([
        ['non-breaking space after a marker', '> - first\n>   - \u00A0\n> - [x] last\n'],
        ['Setext-like quote continuation', '[^a]:\n\n    > paragraph\n==\n\n\n    code\n'],
        ['table-like quote continuation', '- first\n- > paragraph\n-:\n[^a]:\n\n- last\n'],
        ['consecutive quoted lists', '> - a\n[x] t\n> - b\n$$\nabc\n$$\nend\n'],
        ['a CRLF separator inside a quote', '> - a\n> - b\n\r\n> - c\n>\n> - d\n'],
        ['alert followed by a rule', '> [!NOTE]\n> 12. [x] done\n> ---\n> tail\n'],
        ['alert with an empty ordered item', '> [!NOTE]\n> 1. \n> ---\n>    <em>word</em>\n[^b]: end'],
        ['alert with an empty bullet', '> [!TIP]\n> * \n> ---\n>    more\n'],
        ['indented code following an empty task', '> 1) [x]  \n    more code\n>    [id](file)\n'],
        ['indented code ending in a rule', '> -\n>            ---\n'],
        ['alert with two ordered lists', '> [!TIP]\n> Text\n>\n> 2. > xx\n*2. next\n>\n> 2. again\n'],
        ['a deeply indented sibling', '> -\n>      paragraph\nlazy\n>      ## heading\n'],
    ])('preserves quoted blocks with %s', (_case, markdown) => {
        const reader = new MarkdownToState({ footnote: true, githubAlerts: true, texMathDollars: true });
        const before = reader.generate(markdown);
        const saved = serialize(before);
        expect(saved.trim()).not.toBe('');
        expect(reader.generate(saved)).toEqual(before);
        expect(serialize(reader.generate(saved))).toBe(saved);
    });

    it.each([
        ['0.', '- ', 'bullet-list'],
        ['2)', '---', 'thematic-break'],
    ])('keeps the first loose item under the alert marker with %s', (marker, dash, block) => {
        const reader = new MarkdownToState({ githubAlerts: true });
        const markdown = `> [!NOTE]\n> ${marker} > **\n>    ${dash}\n>\n>    😀###\n\n    n_*\n`;
        const initial = reader.generate(markdown);
        expect(initial[0]).toMatchObject({
            name: 'github-alert',
            children: [{
                name: 'order-list',
                meta: { start: Number(marker[0]), loose: true },
                children: [{
                    name: 'list-item',
                    children: [
                        { name: 'block-quote' },
                        { name: block },
                        { name: 'paragraph', text: '😀###' },
                    ],
                }],
            }],
        });
        const written = serialize(initial);
        expect(written).toBe(markdown);
        expect(reader.generate(written)).toEqual(initial);
        expect(serialize(reader.generate(written))).toBe(written);
    });

    it.each(['- ', '1. '])('retains the blank before a rule after an ordinary %s list in an alert', (marker) => {
        const source = `> [!TIP]\n> ${marker}item\n>\n> ---\n>\n> more\n`;
        const reader = new MarkdownToState({ githubAlerts: true });
        expect(serialize(reader.generate(source))).toBe(source);
    });

    it.each([
        '> \r\n',
        '> heading\n>\n> \r\n',
        '> # heading\n> \r\n',
        '> a\n>\n> \r\n>\n> b\n',
        '> > nested\n> > ta\n> >\n> > [^ab]: \n\r\n',
    ])('retains a literal CR at its original quote depth in %j', (markdown) => {
        const initial = parse(markdown, true);
        const quote = initial[0];
        expect(quote.name).toBe('block-quote');
        const inner = quote.name === 'block-quote' && quote.children[0]?.name === 'block-quote'
            ? quote.children[0]
            : quote;
        if (inner.name !== 'block-quote')
            throw new Error('Missing quoted paragraph');
        expect(inner.children).toContainEqual({ name: 'paragraph', text: '\r' });
        const saved = serialize(initial);
        expect(parse(saved, true)).toEqual(initial);
        expect(serialize(parse(saved, true))).toBe(saved);
    });

    it.each([
        ['-', '---', 'thematic-break'],
        ['*', '***', 'thematic-break'],
        ['*', '**', 'paragraph'],
        ['-', '- \n    - ', 'bullet-list'],
    ])('does not join %s and %s into a horizontal rule', (marker, first, kind) => {
        const input = `${marker}\n  ${first}\n\n  body\n`;
        const before = parse(input);
        expect(before).toMatchObject([{
            name: 'bullet-list',
            children: [{ name: 'list-item', children: [{ name: kind }, { name: 'paragraph', text: 'body' }] }],
        }]);
        const saved = serialize(before);
        expect(parse(saved)).toEqual(before);
        expect(serialize(parse(saved))).toBe(saved);
    });

    it.each([1, 2, 3, 4, 'dfm', 'tab'])('preserves siblings after a leading nested list at indent %s', (listIndentation) => {
        const writer = new ExportMarkdown({ listIndentation });
        for (const source of [
            '- \n  - alpha\n\n  body\n',
            '2. \n   + alpha\n   + beta\n\n   body\n',
            '-\n  1. x\n     y\n\n  body\n',
            '- - x\n\n  body\n',
            '-\n  + a\n  + b\n\n  > quote\n\n  body\n',
        ]) {
            const initial = parse(source);
            const list = initial[0];
            if (list.name !== 'bullet-list' && list.name !== 'order-list')
                throw new Error('Missing parent list');
            const blocks = list.children[0].children;
            expect(blocks[0].name).toMatch(/^(?:bullet|order)-list$/);
            expect(blocks.at(-1)).toEqual({ name: 'paragraph', text: 'body' });
            const written = writer.generate(initial);
            expect(parse(written), source).toEqual(initial);
            expect(writer.generate(parse(written)), source).toBe(written);
        }
    });

    it.each([
        '- [x] a\n  | --- |\n  - other\n',
        '- [x] a | b |\n  | --- | --- |\n  | c | d |\n',
        '1. [x] a | b |\n   | --- | --- |\n   | c | d |\n',
    ])('keeps a table starting on the checkbox line when toggling %j', (markdown) => {
        const before = parse(markdown);
        const task = before[0];
        if (task.name !== 'task-list')
            throw new Error('Missing task list');
        const item = task.children[0];
        expect(item.meta.checked).toBe(true);
        const header = item.children[0];
        if (header.name !== 'table')
            throw new Error('Missing table');
        expect(header.children[0].children[0].text).toBe('a');
        for (const checked of [true, false]) {
            item.meta.checked = checked;
            const saved = serialize(before);
            expect(saved.match(/\[[ x]\]/g)).toEqual([checked ? '[x]' : '[ ]']);
            expect(parse(saved)).toEqual(before);
            expect(serialize(parse(saved))).toBe(saved);
        }
    });

    it.each([
        ['[x] [x] first | second |', '[x] first'],
        ['[x] [ ] | second |', '[ ]'],
        ['[x] | second |', ''],
        ['[x] \n  | [x] first | second |', '[x] first'],
    ])('keeps the authored first cell separate from the checkbox %j', (header, text) => {
        const before = parse(`- ${header}\n  | --- | --- |\n  | a | b |\n`);
        const task = before[0];
        if (task.name !== 'task-list')
            throw new Error('Missing task list');
        const item = task.children[0];
        const table = item.children.find(block => block.name === 'table');
        if (table?.name !== 'table')
            throw new Error('Missing table');
        expect(table.children[0].children.map(cell => cell.text)).toEqual([text, 'second']);
        item.meta.checked = false;
        const saved = serialize(before);
        expect(parse(saved)).toEqual(before);
        expect(serialize(parse(saved))).toBe(saved);
    });

    it.each([
        '> 007. [ ] task\ncontinued\n> 007. plain\n',
        '> 1. list\ncontinued\n> 1. [ ] task\n',
        '> 2. > nested\ncontinued\n>\n> 2. next\n',
        '> 1. [x] A\n>    1. a\n[x] b\n> 1. [ ] B\n',
    ])('keeps quoted list numbering across an unprefixed continuation %j', (source) => {
        const reader = new MarkdownToState({ fancyLists: true });
        const writer = new ExportMarkdown({ fancyLists: true });
        const before = reader.generate(source);
        const saved = writer.generate(before);
        expect(saved).not.toContain('<!-- -->');
        expect(reader.generate(saved)).toEqual(before);
        expect(writer.generate(reader.generate(saved))).toBe(saved);
    });

    it.each([
        '0. [ ] parent\n   - <u>\na##\n[^b]: end\n',
        '0. [x] parent\n   - child\n   a##\n[^b]: end\n',
        '> 1. [ ] parent\n>    - > a\n>    a##\n[^b]: end\n',
    ])('does not absorb a sibling footnote into a nested item %j', (source) => {
        const before = parse(source, true);
        const parent = before[0].name === 'block-quote' ? before[0].children[0] : before[0];
        if (parent.name !== 'task-list')
            throw new Error('Expected a task list');
        expect(parent.meta.loose).toBe(false);
        const blocks = parent.children[0].children;
        expect(blocks.map(child => child.name)).toEqual(['paragraph', 'bullet-list', 'footnote']);
        expect(blocks[2]).toMatchObject({ meta: { identifier: 'b' }, children: [{ text: 'end' }] });
        const saved = serialize(before);
        expect(parse(saved, true)).toEqual(before);
        expect(serialize(parse(saved, true))).toBe(saved);
    });

    it.each([
        ['0. [ ] parent\n   - <u>\ncontinued\n[^b]: end\n', [
            { name: 'html-block', text: '<u>\ncontinued\n[^b]: end' },
        ]],
        ['0. [x] parent\n   - child\n   continued\n[^b]: end\n', [
            { name: 'paragraph', text: 'child\ncontinued' },
            { name: 'footnote', meta: { identifier: 'b' }, children: [{ text: 'end' }] },
        ]],
        ['> 1. [ ] parent\n>    - > a\n>    continued\n[^b]: end\n', [
            { name: 'block-quote', children: [
                { name: 'paragraph', text: 'a\ncontinued' },
                { name: 'footnote', meta: { identifier: 'b' }, children: [{ text: 'end' }] },
            ] },
        ]],
    ] as const)('preserves a nested continuation ending in a footnote marker %j', (source, children) => {
        const before = parse(source, true);
        const parent = before[0].name === 'block-quote' ? before[0].children[0] : before[0];
        if (parent.name !== 'task-list')
            throw new Error('Expected a task list');
        expect(parent.meta.loose).toBe(false);
        const blocks = parent.children[0].children;
        expect(blocks.map(child => child.name)).toEqual(['paragraph', 'bullet-list']);
        expect(blocks[1]).toMatchObject({ meta: { loose: false }, children: [{ children }] });
        const saved = serialize(before);
        expect(parse(saved, true)).toEqual(before);
        expect(serialize(parse(saved, true))).toBe(saved);
    });

    it('keeps an empty final item separate from the following code', () => {
        const input = '- first\n-\n\n\n    code\n';
        const before = parse(input);
        expect(before.map(block => block.name)).toEqual(['bullet-list', 'code-block']);
        expect(parse(serialize(before))).toEqual(before);
    });

    it('keeps a quoted code block separate without changing its indentation', () => {
        const input = '> 10. ## head\n>\n> 10.     # bar\n>\n>    foo\n\n- a\n';
        const before = parse(input);
        expect(serialize(before)).toBe(input);
        expect(parse(serialize(before))).toEqual(before);
    });

    it('keeps a tight list inside a footnote body tight', () => {
        const markdown = '[^a]:\n    - a\n      ```\n      x\n      ```\n    - b\n';
        const before = parse(markdown, true);
        const output = serialize(before);
        expect(parse(output, true)).toEqual(before);
        expect(serialize(parse(output, true))).toBe(output);
    });

    it.each([
        ['literal indentation', '> (i) item\n>          > not a quote\nlazy\n> next\n'],
        ['heading at the content column', '> a. item\n>    😀\nlazy\n>    ## head\n'],
        ['heading outside the item', '> a. item\nlazy\n>   ## head\n'],
        ['tight footnotes', '> (i) text\n[^a]: first\n[^b]: second\n'],
        ['two ordered items', '> 1. > (i) xx\n>    [x](a)\n> 1. next\n[^b]: end\n'],
        ['quote followed by a nested task', '> + > (i) xx\n>   **\n>   1. [x] task\n'],
        ['inline tag in a tight item', '> 1. > (i) xx\n>    first\n>    <u>\n'],
    ])('keeps the block tree after a quoted continuation with %s', (_case, markdown) => {
        const reader = new MarkdownToState({ fancyLists: true, footnote: true });
        const writer = new ExportMarkdown({ listIndentation: 1, fancyLists: true });
        const states = reader.generate(markdown);
        const saved = writer.generate(states);
        expect(states[0].name).toBe('block-quote');
        expect(saved.startsWith('> ')).toBe(true);
        expect(reader.generate(saved)).toEqual(states);
        expect(writer.generate(reader.generate(saved))).toBe(saved);
    });

    it('preserves all literal columns before a quote marker in a continuation', () => {
        const markdown = '> (i) item\n>          > not a quote\nlazy\n> next\n';
        const states = new MarkdownToState({ fancyLists: true }).generate(markdown);
        const out = new ExportMarkdown({ listIndentation: 1, fancyLists: true }).generate(states);
        expect(out).toContain('>          > not a quote\n');
    });

    it('keeps the content-column heading inside its item on the first parse', () => {
        const reader = new MarkdownToState({ fancyLists: true });
        const lazy = reader.generate('> a. item\n>    😀\nlazy\n>    ## head\n');
        const explicit = reader.generate('> a. item\n>    😀\n>    lazy\n>    ## head\n');
        expect(lazy).toEqual(explicit);
        expect(lazy).toMatchObject([{
            name: 'block-quote',
            children: [{
                name: 'order-list',
                meta: { loose: false },
                children: [{ children: [{ text: 'item\n😀\nlazy' }, { name: 'atx-heading', text: '## head' }] }],
            }],
        }]);
    });

    it.each([
        ['type 6 HTML', '<div>\nx\n</div>'],
        ['type 7 HTML', '<x-widget>\nx\n</x-widget>'],
    ])('keeps a paragraph after %s outside the HTML block', (_name, html) => {
        const state: IBulletListState = {
            name: 'bullet-list',
            meta: { marker: '-', loose: false },
            children: [{
                name: 'list-item',
                children: [{ name: 'html-block', text: html }, { name: 'paragraph', text: 'body' }],
            }],
        };

        const list = parse(serialize([state]))[0] as IBulletListState;
        expect(list.children[0].children).toEqual(state.children[0].children);
        expect(list.meta.loose).toBe(true);
    });

    it.each([
        '<x-widget>',
        '<STYLE>\nx\n</STYLE>',
    ])('keeps edited HTML separate from a paragraph: %s', (html) => {
        const state: IBulletListState = {
            name: 'bullet-list',
            meta: { marker: '-', loose: false },
            children: [{
                name: 'list-item',
                children: [{ name: 'paragraph', text: 'body' }, { name: 'html-block', text: html }],
            }],
        };

        const list = parse(serialize([state]))[0] as IBulletListState;
        expect(list.children[0].children).toEqual(state.children[0].children);
    });

    it('does not pull an unprefixed paragraph into a blockquote', () => {
        const state: IBulletListState = {
            name: 'bullet-list',
            meta: { marker: '-', loose: false },
            children: [{
                name: 'list-item',
                children: [
                    { name: 'block-quote', children: [{ name: 'paragraph', text: 'quoted' }] },
                    { name: 'paragraph', text: 'outside' },
                ],
            }],
        };

        const list = parse(serialize([state]))[0] as IBulletListState;
        expect(list.children[0].children).toEqual(state.children[0].children);
    });

    it.each(['top level', 'tight item', 'loose item'])(
        'keeps two indented code blocks distinct at %s without mutating state',
        (context) => {
            const code = (text: string): ICodeBlockState => ({
                name: 'code-block',
                meta: { type: 'indented', lang: '' },
                text,
            });
            const children = [code('a'), code('b\n```\nc')];
            const states: TState[] = context === 'top level'
                ? children
                : [{
                        name: 'bullet-list',
                        meta: { marker: '-', loose: context === 'loose item' },
                        children: [{ name: 'list-item', children }],
                    }];
            const snapshot = structuredClone(states);
            const output = serialize(states);
            const after = parse(output);
            const blocks = context === 'top level'
                ? after
                : (after[0] as IBulletListState).children[0].children;

            expect(blocks.map(block => block.name)).toEqual(['code-block', 'code-block']);
            expect(blocks.map(block => (block as ICodeBlockState).text)).toEqual(children.map(block => block.text));
            expect(states).toEqual(snapshot);
            expect(serialize(after)).toBe(output);
        },
    );
});
