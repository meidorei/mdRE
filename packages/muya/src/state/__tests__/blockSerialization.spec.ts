// @vitest-environment happy-dom
import type Parent from '../../block/base/parent';
import type TreeNode from '../../block/base/treeNode';
import type CodeBlock from '../../block/commonMark/codeBlock';
import type { Nullable } from '../../types';
import type { ICodeBlockState } from '../types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

function roundTrip(md: string): string {
    const states = new MarkdownToState({
        footnote: false,
        texMathDollars: true,
        texMathGfm: false,
        texMathSingleBackslash: false,
        texMathDoubleBackslash: false,
        trimUnnecessaryCodeBlockEmptyLines: false,
        frontMatter: true,
    }).generate(md);
    return new ExportMarkdown({ listIndentation: 1 }).generate(states);
}

function parse(md: string) {
    return new MarkdownToState({
        footnote: false,
        texMathDollars: true,
        texMathGfm: false,
        texMathSingleBackslash: false,
        texMathDoubleBackslash: false,
        trimUnnecessaryCodeBlockEmptyLines: false,
        frontMatter: true,
    }).generate(md);
}

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function findCodeBlock(muya: Muya): CodeBlock {
    let node: Nullable<TreeNode> = muya.editor.scrollPage!.firstContentInDescendant();
    while (node && node.blockName !== 'code-block')
        node = node.parent;
    return node as CodeBlock;
}

describe('stateToMarkdown — paragraph text and separators', () => {
    it('preserves the exact boundaries of root text blocks, and falls back for containers', () => {
        const writer = new ExportMarkdown();
        const root = writer.generate([
            { name: 'atx-heading', text: '## 题 ###  ', meta: { level: 2 } },
            { name: 'paragraph', text: 'a  \n文📝\t' },
            { name: 'thematic-break', text: '* * *' },
            { name: 'html-block', text: '<div>\nline\n</div>' },
            { name: 'paragraph', text: '' },
        ]);
        expect(root).toBe('## 题 ###  \n\na  \n文📝\t\n\n* * *\n\n<div>\nline\n</div>\n\n\n');
        expect(writer.generate([
            { name: 'paragraph', text: 'first' },
            { name: 'block-quote', children: [{ name: 'paragraph', text: 'a\n\nb' }] },
            { name: 'paragraph', text: 'last' },
        ])).toBe('first\n\n> a\n> \n> b\n\nlast\n');
    });

    it('keeps soft breaks, trailing spaces, an empty paragraph and a final line break verbatim', () => {
        const output = new ExportMarkdown().generate([
            { name: 'paragraph', text: '中文📝  \nnext\t\n' },
            { name: 'paragraph', text: '' },
            { name: 'thematic-break', text: '  * * *' },
            { name: 'paragraph', text: 'last  ' },
        ]);
        expect(output).toBe('中文📝  \nnext\t\n\n\n\n\n  * * *\n\nlast  \n');
    });

    it('prefixes each quoted line, including blank lines and a multiline Setext heading', () => {
        const output = new ExportMarkdown().generate([{
            name: 'block-quote',
            children: [
                { name: 'paragraph', text: 'line one\n\nline three' },
                { name: 'setext-heading', text: 'title\ncontinued', meta: { level: 2 }, syntax: { underline: '----' } },
            ],
        }]);
        expect(output).toBe('> line one\n> \n> line three\n>\n> title\n> continued\n> ----\n');
    });
});

describe('stateToMarkdown — heading round-trip', () => {
    it('round-trips an atx heading at every level', () => {
        const md = `# h1

## h2

### h3

#### h4

##### h5

###### h6
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a setext h1 with `===` underline', () => {
        const md = `Hello world
===========
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a setext h2 with `---` underline', () => {
        const md = `Hello world
-----------
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a thematic break', () => {
        const md = `before

---

after
`;
        expect(roundTrip(md)).toBe(md);
    });
});

describe('stateToMarkdown — code block round-trip', () => {
    it('round-trips a fenced code block with a language tag', () => {
        const md = `\`\`\`js
const x = 1;
const y = 2;
\`\`\`
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a fenced code block without a language tag', () => {
        const md = `\`\`\`
plain code
two lines
\`\`\`
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a fenced code block containing blank lines', () => {
        const md = `\`\`\`js
line 1

line 3
\`\`\`
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a tilde-fenced code block with a language tag', () => {
        const md = `~~~js
const x = 1;
~~~
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a tilde-fenced code block without a language tag', () => {
        const md = `~~~
plain code
~~~
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('keeps the tilde fence when its info string contains backticks', () => {
        // CommonMark §4.5 Example 146: a tilde info string may contain
        // backticks and tildes; the fence character must not be rewritten.
        const md = `~~~aa \`\`\` ~~~
foo
~~~
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('separates a leading tilde in the info string from the opening fence', () => {
        const md = '~~~ ~~example\nx\n~~~\n\nafter\n';
        expect(roundTrip(md)).toBe(md);
        expect(parse(roundTrip(md))).toEqual(parse(md));
    });

    it('always records fenceChar for fenced blocks', () => {
        const tilde = parse('~~~js\nx\n~~~\n')[0] as ICodeBlockState;
        expect(tilde.meta).toEqual({ type: 'fenced', lang: 'js', fenceChar: '~' });

        const backtick = parse('```js\nx\n```\n')[0] as ICodeBlockState;
        expect(backtick.meta).toEqual({ type: 'fenced', lang: 'js', fenceChar: '`' });

        const indented = parse('    x\n')[0] as ICodeBlockState;
        expect(indented.meta.fenceChar).toBeUndefined();
    });

    it('grows the tilde fence past an interior run of the same character', () => {
        const md = `~~~~
~~~
~~~~
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('switches to a tilde fence when a backtick fence carries a backtick in its info string', () => {
        const out = new ExportMarkdown({ listIndentation: 1 }).generate([
            { name: 'code-block', meta: { type: 'fenced', lang: 'a`b', fenceChar: '`' }, text: 'x' },
        ]);
        expect(out).toContain('~~~a`b');
        expect(out).toContain('~~~\n');
    });
});

describe('stateToMarkdown — generated backtick fences', () => {
    it.each(['mermaid', 'plantuml', 'vega-lite', 'flowchart', 'sequence', 'math'])('protects literal fence lines in %s', (lang) => {
        const parser = new MarkdownToState({ texMathGfm: true });
        const writer = new ExportMarkdown({ listIndentation: 1 });
        const raw = [`~~~${lang}`, 'head', '```', '  `````  ', 'tail', '~~~'];
        const block = parser.generate(raw.join('\n'))[0];
        expect(block.name).toBe(lang === 'math' ? 'math-block' : 'diagram');
        for (const source of [
            raw.join('\n'),
            ['- intro', ...raw.map(line => `  ${line}`), '- next'].join('\n'),
        ]) {
            const states = parser.generate(source);
            const saved = writer.generate(states);
            expect(saved).toContain(`${'`'.repeat(6)}${lang}\n`);
            expect(parser.generate(saved)).toEqual(states);
            expect(writer.generate(parser.generate(saved))).toBe(saved);
        }
    });

    it('keeps the usual delimiters when there is no closing run', () => {
        const source = '```mermaid\nA[```] --> B\n```\n\n$$\nx + y\n$$\n';
        expect(roundTrip(source)).toBe(source);
    });
});

describe('stateToMarkdown — blockquote round-trip', () => {
    it('round-trips a single-line blockquote', () => {
        const md = `> quoted
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a multi-line blockquote', () => {
        const md = `> first line
> second line
> third line
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a nested blockquote', () => {
        const md = `> outer
>
> > inner quoted
`;
        expect(roundTrip(md)).toBe(md);
    });
});

describe('stateToMarkdown — math block round-trip', () => {
    it('round-trips a `$$`-delimited math block', () => {
        const md = `$$
a^2 + b^2 = c^2
$$
`;
        expect(roundTrip(md)).toBe(md);
    });
});

describe('stateToMarkdown — table round-trip', () => {
    // The column width emitted by stateToMarkdown is `max(5, cell+2)`, so a
    // table with single-character cells canonicalises to width-5 columns.
    it('round-trips a simple 2x2 table with default alignment', () => {
        const md = `| a   | b   |
| --- | --- |
| 1   | 2   |
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a table with explicit left/center/right alignment', () => {
        const md = `| a   | b   | c   |
|:--- |:---:| ---:|
| 1   | 2   | 3   |
`;
        expect(roundTrip(md)).toBe(md);
    });
});

describe('stateToMarkdown — table edge cases', () => {
    it('round-trips a cell containing an escaped pipe', () => {
        // Pipes inside cells must be `\|`-escaped both at parse time
        // (markdownToState.restoreTableEscapeCharacters) and at serialize
        // time. Column width is `max(5, longestCell + 2)`, so col 1 (one
        // char `a`) gets width 5 and col 2 (`b \|piped`, 9 chars) gets 11.
        const md = `| a   | b \\|piped |
| --- | --------- |
| 1   | 2         |
`;
        expect(roundTrip(md)).toBe(md);
    });

    it('serialises an empty trailing cell as a blank cell, not nothing', () => {
        const md = `| a   | b   |
| --- | --- |
| 1   |     |
`;
        expect(roundTrip(md)).toBe(md);
    });
});

describe('muya getMarkdown — ordered list source markers', () => {
    it('serializes the committed tree without mutating lists, tables or nested content', () => {
        const md = '1. One\n1. Two\n   - Three\n\n> Quote\n\n| A | B |\n| --- | ---: |\n| x | y |\n';
        const muya = bootMuya(md);
        const state = muya.editor.jsonState;
        const before = state.getState();
        const expected = state.getMarkdownFromState(state.getState());
        const freeze = (value: unknown): void => {
            if (value && typeof value === 'object') {
                Object.freeze(value);
                Object.values(value).forEach(freeze);
            }
        };
        freeze(state.rawState);
        const clone = vi.spyOn(state, 'getState');
        expect(muya.getMarkdown()).toBe(expected);
        expect(muya.getMarkdown()).toBe(expected);
        expect(clone).not.toHaveBeenCalled();
        expect(state.rawState).toEqual(before);
        const copy = muya.getState();
        copy.length = 0;
        expect(state.rawState).toEqual(before);
    });

    // `getMarkdown` serializes the JSON state, which only sees block metadata
    // once an edit re-inserts the list from `block.getState()` (as toggling a
    // loose list or indenting does). Replacing the list with its clone forces
    // that path without changing the list's structure.
    it('preserves repeated ordered markers after the list is rebuilt from its blocks (#4772)', () => {
        const md = `Below is the numbered list:

1. One
1. Two
1. Three

Text after numbered list.
`;
        const muya = bootMuya(md);
        const list = muya.editor.scrollPage!.find(1) as Parent;

        list.replaceWith(list.clone());
        muya.flush();

        expect(muya.getMarkdown()).toBe(md);
    });
});

describe('markdownToState — indented code block', () => {
    it('parses a 4-space-indented block as a code-block with meta.type "indented"', () => {
        const states = parse('    code\n');

        expect(states.length).toBe(1);
        const state = states[0];
        expect(state.name).toBe('code-block');
        if (state.name !== 'code-block')
            throw new Error('expected a code-block state');
        expect(state.meta.type).toBe('indented');
        expect(state.meta.lang).toBe('');
        expect(state.text).toBe('code');
    });

    it('round-trips an indented code block back to 4-space-indented markdown', () => {
        const md = '    code\n';
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a multi-line indented code block preserving each line indent', () => {
        const md = '    line one\n    line two\n';
        expect(roundTrip(md)).toBe(md);
    });
});

describe('codeBlock — setting lang promotes an indented block to fenced', () => {
    it('flips meta.type indented -> fenced and updates the live block lang', async () => {
        const muya = bootMuya('    code\n');
        const codeBlock = findCodeBlock(muya);
        expect(codeBlock).toBeTruthy();
        expect(codeBlock.meta.type).toBe('indented');

        codeBlock.lang = 'js';

        expect(codeBlock.meta.type).toBe('fenced');
        expect(codeBlock.meta.lang).toBe('js');

        await vi.waitFor(() => {
            const state = muya.getState()[0];
            expect(state.name).toBe('code-block');
            if (state.name !== 'code-block')
                throw new Error('expected a code-block state');
            expect(state.meta.type).toBe('fenced');
            expect(state.meta.fenceChar).toBe('`');
        });
    });

    it('swaps the DOM class from mu-indented-code to mu-fenced-code', () => {
        const muya = bootMuya('    code\n');
        const codeBlock = findCodeBlock(muya);
        const node = codeBlock.domNode as HTMLElement;
        expect(node.classList.contains('mu-indented-code')).toBe(true);
        expect(node.classList.contains('mu-fenced-code')).toBe(false);

        codeBlock.lang = 'js';

        expect(node.classList.contains('mu-indented-code')).toBe(false);
        expect(node.classList.contains('mu-fenced-code')).toBe(true);
    });

    it('emits a fenced block from getMarkdown (CHARACTERIZATION: drops the language tag — see suspectedBugs)', async () => {
        const muya = bootMuya('    code\n');
        const codeBlock = findCodeBlock(muya);

        codeBlock.lang = 'js';

        // The setter dispatches an OT op ONLY for `meta.type`, never for
        // `meta.lang`. So the serialized JSON state ends up `fenced` but with
        // an EMPTY language: getMarkdown opens a bare ``` fence and the `js`
        // info string is lost. This pins the actual current behaviour.
        await vi.waitFor(() => {
            const md = muya.getMarkdown();
            expect(md).toContain('```');
            expect(md).toContain('code');
        });

        const md = muya.getMarkdown();
        expect(md.startsWith('    ')).toBe(false);
        // Bug: the language tag never reaches the serializer.
        expect(md).not.toContain('```js');
        expect(md).toBe('```\ncode\n```\n');

        const state = muya.getState()[0];
        if (state.name !== 'code-block')
            throw new Error('expected a code-block state');
        expect(state.meta.lang).toBe('');
        expect(codeBlock.meta.lang).toBe('js');
    });
});

describe('end of a block during editing', () => {
    it.each(['unclosed\n   ', 'first\n\nlast\n\t'])('retains a whitespace-only final continuation %j', (text) => {
        const before = parse(text);
        const saved = new ExportMarkdown().generate(before);
        expect(saved).toBe(text);
        expect(parse(saved)).toEqual(before);
    });

    it.each(['body', '- item'])('keeps an unfinished tag separate before %s', (tail) => {
        const text = `<details \n\n</details>\n\n${tail}\n`;
        const before = parse(text);
        expect(before.slice(0, 2).map(block => block.name)).toEqual(['html-block', 'html-block']);
        expect(parse(roundTrip(text))).toEqual(before);
    });
});

describe('unprefixed lines inside quotes', () => {
    it.each([
        '> top\n  ===\n> text\n',
        '> top\n| --- |\n> text\n',
        '> [label]:\nurl\n> tail\n',
        '> baz\n>     [id](file)\n:-: | -----------:\n>     **b**\n',
        '> <style\nb\n> c\n',
    ])('keeps the continuation literal in %j', (input) => {
        const before = parse(input);
        expect(before[0]).toMatchObject({ name: 'block-quote', children: [{ name: 'paragraph' }] });
        expect(parse(roundTrip(input))).toEqual(before);
    });
});

describe('stateToMarkdown — frontmatter round-trip', () => {
    it.each([
        '---\nTitle\n---\n---',
        '---\n\n- first\n- next\n\n---',
        '---\nx: title---',
        '---\nTitle\n---\nFollowing\n---',
        '---\nTitle\n---\n---\nTitle\n---\n> Body',
    ])('does not consume a later delimiter as metadata in %j', (input) => {
        const states = parse(input);
        expect(states[0].name).toBe('thematic-break');
        expect(parse(roundTrip(input))).toEqual(states);
    });

    it('keeps normal block separators when front matter is disabled', () => {
        const reader = new MarkdownToState({ frontMatter: false });
        const writer = new ExportMarkdown({ frontMatter: false });
        const before = reader.generate('---\nTitle\n---\n\n# Heading\n');
        const saved = writer.generate(before);
        expect(saved).toBe('---\n\nTitle\n---\n\n# Heading\n');
        expect(reader.generate(saved)).toEqual(before);
    });

    it('keeps a thematic break and a Setext heading distinct from YAML', () => {
        const before = parse('---\nTitle\n---\nFollowing text\n');
        expect(before.map(block => block.name)).toEqual(['thematic-break', 'setext-heading', 'paragraph']);
        const md = new ExportMarkdown().generate(before);
        expect(parse(md)).toEqual(before);
        expect(roundTrip(md)).toBe(md);
    });

    it('round-trips a YAML frontmatter block', () => {
        // FRONT_REG (utils/marked/frontMatter.ts) requires two newlines
        // after the closing `---`, so canonical YAML frontmatter has a
        // blank line before the document body.
        const md = `---
title: hello
author: world
---

# body
`;
        expect(roundTrip(md)).toBe(md);
    });
});
