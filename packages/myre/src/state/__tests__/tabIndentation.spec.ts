import type { TState } from '../types';
import { describe, expect, it } from 'vitest';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

function codeTexts(states: TState[]): string[] {
    return states.flatMap(state => state.name === 'code-block'
        ? [state.text]
        : 'children' in state ? codeTexts(state.children) : []);
}

describe('tab list serialization', () => {
    it.each([
        '> - a\n:smile:\n> - b\n',
        '> 1. 甲\n  续行\n> 1. 乙\n',
        '> - a\n\t前缀\t正文\n> - b\n',
        '> - > a\nlazy\n> - b\n',
        '> [!NOTE]\n> - first\n第二行\n> - next\n',
    ])('keeps the content column when a list continuation omits the quote marker in %j', (markdown) => {
        const parser = new MarkdownToState({ githubAlerts: true });
        const writer = new ExportMarkdown({ listIndentation: 'tab' });
        const initial = parser.generate(markdown);
        const saved = writer.generate(initial);
        const reopened = parser.generate(saved);
        expect(reopened, saved).toEqual(initial);
        expect(writer.generate(reopened)).toBe(saved);
    });

    it.each([
        '[^a]: - first\n    - second\n',
        '[^a]: 注释\n<!-- -->\n1. b\n',
        '[^a]: 注释\n\n    - top\n      - inner\n    - end\n',
        '[^a]: 注释\n\n    - top\n      ~~~js\n      x\t= 1\n      ~~~\n',
        '> [^a]: 注释\n>\n>     1. first\n>        1. one\n>        2. two\n>     2. second\n',
        '- 正文\n\n  [^a]: 注释\n\n      1. first\n         1. one\n         2. two\n      2. second\n',
    ])('preserves the four-space footnote boundary around lists in %j', (markdown) => {
        const parser = new MarkdownToState({ footnote: true });
        const writer = new ExportMarkdown({ listIndentation: 'tab' });
        const initial = parser.generate(markdown);
        const saved = writer.generate(initial);
        const reopened = parser.generate(saved);
        expect(reopened, saved).toEqual(initial);
        expect(writer.generate(reopened)).toBe(saved);
    });

    it('uses literal spaces within a footnote without changing subsequent lists or code tabs', () => {
        const parser = new MarkdownToState({ footnote: true });
        const writer = new ExportMarkdown({ listIndentation: 'tab' });
        const markdown = '[^a]: 注释\n\n    - top\n      ~~~js\n      x\t= 1\n      ~~~\n\n- outside\n\t- nested\n';
        const initial = parser.generate(markdown);
        expect(initial).toMatchObject([
            { name: 'footnote', children: [{ name: 'paragraph' }, { name: 'bullet-list' }] },
            { name: 'bullet-list' },
        ]);
        const saved = writer.generate(initial);
        expect(saved).toBe(markdown);
        expect(parser.generate(saved)).toEqual(initial);
        expect(codeTexts(initial)).toEqual(['x\t= 1']);
        expect(writer.generate(parser.generate('- a\n  - b\n'))).toBe('- a\n\t- b\n');
    });

    it('keeps a tab-indented child on its own line before an outer paragraph', () => {
        const parser = new MarkdownToState();
        const writer = new ExportMarkdown({ listIndentation: 'tab' });
        const markdown = '-\n\t- 嵌套条目\n\n  仍在外层\n';
        const initial = parser.generate(markdown);
        expect(initial).toMatchObject([{
            name: 'bullet-list',
            children: [{ children: [{ name: 'bullet-list' }, { name: 'paragraph', text: '仍在外层' }] }],
        }]);
        const saved = writer.generate(initial);
        expect(saved).toBe(markdown);
        expect(parser.generate(saved)).toEqual(initial);
    });

    // CommonMark §2.2 and §4.5 consume structural columns, retaining code tabs.
    it.each([
        ['- a\n\t```python\n\t\tpass\n\t```\n', '\tpass'],
        ['- a\n\t```python\n\tpass\n\t```\n', 'pass'],
        ['- a\n  ```python\n  \tpass\n  ```\n', '\tpass'],
        ['- a\n\n\t\tpass\n', '  pass'],
        ['10. a\n\n\t\tpass\n', 'pass'],
        ['100. a\n\n\t\t\tpass\n', '   pass'],
        ['-\t```python\n\t\tpass\n\t```\n', '\tpass'],
        ['- a\n\t~~~python\n\t\tpass\n\t~~~\n', '\tpass'],
        ['- a\n\t```\n\t\tpass\n', '\tpass'],
        ['- a\n\t- b\n\t  ```python\n\t  \tpass\n\t  ```\n', '\tpass'],
        ['> - a\n>\n> \t\tpass\n', 'pass'],
        ['> - a\n>\n> \t\t\tpass\n', '\tpass'],
        ['> - a\n> \t~~~python\n> \t\tpass\n> \t~~~\n', '\tpass'],
    ])('keeps the code payload in %j', (markdown, expected) => {
        const parser = new MarkdownToState();
        const state = parser.generate(markdown);
        expect(codeTexts(state)).toEqual([expected]);
        const saved = new ExportMarkdown({ listIndentation: 'tab' }).generate(state);
        expect(codeTexts(parser.generate(saved))).toEqual([expected]);
    });

    it.each([
        ['-\t  a \n', 'a '],
        ['-     a  ', 'a  '],
        ['1. -     code   \n', 'code   '],
        ['> -     code   \n', 'code   '],
        ['07) \t[X] ok\n        +     à\n        + \n# head', '[X] ok\n+     à\n+ '],
        ['- item\n\n      x  \n\n# head', 'x  '],
        ['-     a\n   \n# head', 'a'],
        ['-     a \n- next', 'a '],
    ])('retains the last code line after normalizing a list marker in %j', (markdown, expected) => {
        const parser = new MarkdownToState();
        const state = parser.generate(markdown);
        expect(codeTexts(state)).toEqual([expected]);
        const writer = new ExportMarkdown();
        const saved = writer.generate(state);
        expect(parser.generate(saved)).toEqual(state);
        expect(writer.generate(parser.generate(saved))).toBe(saved);
    });

    it.each([
        ['-\t  *\n    \t\n-', '*\n  '],
        ['-     code  \n        \n- [ ] next\n', 'code  \n  '],
        ['1.     a\n       \t\n       b  \t\n       \t\n2. tail\n', 'a\n\t\nb  \t\n\t'],
    ])('retains a whitespace-only code line before the next item in %j', (markdown, expected) => {
        const parser = new MarkdownToState();
        const state = parser.generate(markdown);
        expect(codeTexts(state)).toEqual([expected]);
        for (const listIndentation of [1, 'tab']) {
            const printer = new ExportMarkdown({ listIndentation });
            const saved = printer.generate(state);
            const reopened = parser.generate(saved);
            expect(reopened).toEqual(state);
            expect(printer.generate(reopened)).toBe(saved);
        }
    });

    it.each([
        '- a\n  - b\n    - c\n',
        '100. a\n     - b\n',
        '> - a\n>   - b\n',
        '> 1. a\n>    - child\n',
        '> > 1. a\n> >    - child\n',
        '> 1. [x] a\n>    - [ ] child\n',
        '- - child\n',
        '- a\n\n  ```python\n  \tpass\n  ```\n',
    ])('retains structure and code content when generating tabs for %j', (markdown) => {
        const parser = new MarkdownToState();
        const state = parser.generate(markdown);
        const printer = new ExportMarkdown({ listIndentation: 'tab' });
        const saved = printer.generate(state);
        expect(parser.generate(saved)).toEqual(state);
        expect(printer.generate(parser.generate(saved))).toBe(saved);
    });
});
