// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { zhCN } from '../../../locales';
import { MyRE } from '../../../myre';
import { ParagraphQuickInsertMenu } from '../index';

let editor: MyRE;
let menu: ParagraphQuickInsertMenu;
let host: HTMLElement;

beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    editor = new MyRE(host, { markdown: '', locale: zhCN });
    editor.init();
    menu = new ParagraphQuickInsertMenu(editor);
});

afterEach(() => {
    menu.destroy();
    editor.destroy();
    host.remove();
});

function trigger(source: string) {
    const offset = source.indexOf('|');
    const leaf = editor.editor.scrollPage!.firstContentInDescendant()!;
    editor.transact(() => {
        leaf.text = source.replace('|', '');
        leaf.setCursor(offset, offset, true);
    });
    editor.eventCenter.emit('content-change', { block: leaf });
    return leaf;
}

function pick(label: string) {
    expect(menu.status).toBe(true);
    expect(menu.activeItem?.label).toBe(label);
    menu.selectItem(menu.activeItem!);
    editor.flush();
}

describe('slash menu keyboard navigation', () => {
    function arrow(key: 'ArrowDown' | 'ArrowUp', time: number, repeat = false) {
        const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
        Object.defineProperty(event, 'timeStamp', { value: time });
        editor.domNode.dispatchEvent(event);
        return menu.activeItem?.label;
    }

    it('paces held arrows but never drops individual taps or a direction change', () => {
        trigger('/bt|');
        expect(arrow('ArrowDown', 0)).toBe('atx-heading 2');
        expect(arrow('ArrowDown', 350, true)).toBe('atx-heading 3');
        expect(arrow('ArrowDown', 380, true)).toBe('atx-heading 3');
        expect(arrow('ArrowDown', 410, true)).toBe('atx-heading 3');
        expect(arrow('ArrowDown', 460, true)).toBe('atx-heading 4');
        expect(arrow('ArrowDown', 465)).toBe('atx-heading 5');
        expect(arrow('ArrowUp', 470)).toBe('atx-heading 4');
        expect(arrow('ArrowUp', 820, true)).toBe('atx-heading 3');
        expect(arrow('ArrowUp', 850, true)).toBe('atx-heading 3');
        expect(editor.getMarkdown()).toBe('/bt\n');
    });

    it('stops a held key at either end and keeps wraparound for a fresh tap', () => {
        trigger('/bt|');
        for (let i = 0; i < 5; i++)
            arrow('ArrowDown', i * 150, i !== 0);
        expect(arrow('ArrowDown', 750, true)).toBe('atx-heading 6');
        expect(arrow('ArrowDown', 900, true)).toBe('atx-heading 6');
        expect(arrow('ArrowDown', 910)).toBe('atx-heading 1');
        expect(arrow('ArrowDown', 920)).toBe('atx-heading 2');
        expect(arrow('ArrowUp', 930)).toBe('atx-heading 1');
        expect(arrow('ArrowUp', 1300, true)).toBe('atx-heading 1');
        expect(arrow('ArrowUp', 1310)).toBe('atx-heading 6');
    });
});

describe('slash commands replace just the typed range', () => {
    it.each([
        ['link', 'link', '[](|)'],
        ['autolink', 'auto-link', '<|>'],
        ['maodian', 'anchor-link', '[](#|)'],
        ['加粗', 'strong', '**|**'],
        ['斜体', 'em', '*|*'],
        ['del', 'del', '~~|~~'],
        ['下划线', 'u', '<u>|</u>'],
        ['上标', 'sup', '<sup>|</sup>'],
        ['下标', 'sub', '<sub>|</sub>'],
        ['高亮', 'mark', '<mark>|</mark>'],
        ['行内代码', 'inline_code', '`|`'],
        ['行内公式', 'inline_math', '$|$'],
        ['kbd', 'kbd', '<kbd>|</kbd>'],
    ])('inserts /%s in a sentence with the caret in the new format', (term, label, template) => {
        const prefix = '前🙂文';
        const leaf = trigger(`${prefix}/${term}|后文`);
        pick(label);
        const expected = `${prefix}${template.replace('|', '')}后文`;
        expect(leaf.text).toBe(expected);
        expect(leaf.getCursor()?.start.offset).toBe(prefix.length + template.indexOf('|'));
        expect(editor.getMarkdown()).toBe(`${expected}\n`);
        editor.undo();
        expect(editor.getMarkdown()).toBe(`${prefix}/${term}后文\n`);
        editor.redo();
        expect(editor.getMarkdown()).toBe(`${expected}\n`);
    });

    it('anchors the empty image widget at the command and restores it on redo', () => {
        const leaf = trigger('前🙂文/图片|后文');
        pick('image');
        expect(leaf.text).toBe('前🙂文![]()后文');
        expect(leaf.getCursor()?.start.offset).toBe('前🙂文'.length);
        expect(leaf.domNode!.querySelector('.mu-inline-image.mu-empty-image')).not.toBeNull();
        expect(editor.getMarkdown()).toBe('前🙂文![]()后文\n');
        editor.undo();
        expect(editor.getMarkdown()).toBe('前🙂文/图片后文\n');
        editor.redo();
        expect(editor.getMarkdown()).toBe('前🙂文![]()后文\n');
    });

    it('creates a separate block, preserving both halves and previous soft lines in one undo step', () => {
        trigger('第一行\nleft/h2|right');
        pick('atx-heading 2');
        expect(editor.getState()).toMatchObject([
            { name: 'paragraph', text: '第一行\nleft' },
            { name: 'atx-heading', text: '## ' },
            { name: 'paragraph', text: 'right' },
        ]);
        editor.undo();
        expect(editor.getMarkdown()).toBe('第一行\nleft/h2right\n');
    });

    it.each([
        ['dhyy', 'multiline-quote', 'block-quote', 'fenced', '>>>\n内容\n>>>'],
        ['zmlb', 'alpha-list', 'order-list', 'lower-alpha', 'a. 内容'],
        ['lmlb', 'roman-list', 'order-list', 'lower-roman', 'i. 内容'],
        ['zdbh', 'auto-list', 'order-list', 'default', '#. 内容'],
    ])('creates an editable %s block and serializes its marker', (query, label, name, style, expected) => {
        editor.setOptions({ multilineBlockquote: true, fancyLists: true });
        trigger(`前/${query}|后`);
        pick(label);
        const state = editor.getState();
        expect(state).toMatchObject([
            { name: 'paragraph', text: '前' },
            { name, meta: { style } },
            { name: 'paragraph', text: '后' },
        ]);
        const inserted = editor.editor.scrollPage!.firstChild!.next!;
        if (!inserted.isParent())
            throw new Error('Expected an editable block');
        const content = inserted.firstContentInDescendant()!;
        expect(content.getCursor()?.start.offset).toBe(0);
        editor.transact(() => {
            content.text = '内容';
        });
        editor.flush();
        expect(editor.getMarkdown()).toContain(expected);
    });

    it('does not split the paragraph until the table size is confirmed', () => {
        let choose: ((row: number, column: number) => void) | undefined;
        editor.eventCenter.on('myre-table-picker', (_data, _reference, handler) => {
            choose = handler;
        });
        trigger('前/table|后');
        pick('table');
        expect(editor.getMarkdown()).toBe('前/table后\n');
        expect(choose).toBeTypeOf('function');
        choose!(2, 1);
        editor.flush();
        expect(editor.getState()).toMatchObject([
            { name: 'paragraph', text: '前' },
            { name: 'table' },
            { name: 'paragraph', text: '后' },
        ]);
        editor.undo();
        expect(editor.getMarkdown()).toBe('前/table后\n');
    });

    it('leaves the source untouched if the table picker outlives its command', () => {
        let choose: ((row: number, column: number) => void) | undefined;
        editor.eventCenter.on('myre-table-picker', (_data, _reference, handler) => {
            choose = handler;
        });
        trigger('前/table|后');
        pick('table');
        editor.undo();
        const markdown = editor.getMarkdown();
        choose!(2, 2);
        editor.flush();
        expect(editor.getMarkdown()).toBe(markdown);
        expect(host.querySelector('table')).toBeNull();
    });

    it('does not execute an old result after moving the caret', () => {
        const leaf = trigger('前/link|后');
        const item = menu.activeItem!;
        leaf.setCursor(0, 0);
        menu.selectItem(item);
        editor.flush();
        expect(editor.getMarkdown()).toBe('前/link后\n');
    });

    it('uses enabled Markdown delimiters when HTML or dollar math is off', () => {
        editor.setOptions({
            disableHtml: true,
            superSubScript: true,
            highlightSyntax: true,
            texMathDollars: false,
            texMathSingleBackslash: true,
        });
        for (const [term, label, source] of [
            ['gl', 'mark', '前====后'],
            ['sb', 'sup', '前^^后'],
            ['xb', 'sub', '前~~后'],
            ['hngs', 'inline_math', '前\\(\\)后'],
        ]) {
            const leaf = trigger(`前/${term}|后`);
            pick(label);
            expect(leaf.text).toBe(source);
        }
    });

    it('removes the search hint on insert without leaking it into the content', () => {
        const leaf = trigger('/|');
        expect(leaf.domNode!.getAttribute('placeholder')).toBe('搜索关键字...');
        const link = menu.renderArray.find(item => item.label === 'link')!;
        menu.selectItem(link);
        expect(leaf.domNode!.hasAttribute('placeholder')).toBe(false);
        expect(leaf.text).toBe('[]()');
    });

    it.each([
        ['提示：/link|。', 'link', '提示：[]()。'],
        ['hello/inline code|!', 'inline_code', 'hello``!'],
        ['前文／链接|后文', 'link', '前文[]()后文'],
        ['[旧链接](a.md)/link|后', 'link', '[旧链接](a.md)[]()后'],
        ['**已有**/bold|后', 'strong', '**已有******后'],
        ['选择/footnote|之后', 'footnote', '选择[^]之后'],
        ['文字/diff-add|。', 'diff-add', '文字{++}。'],
    ])('preserves surrounding Markdown for %s', (source, label, result) => {
        editor.setOptions({ footnote: true, inlineDiff: true });
        const leaf = trigger(source);
        pick(label);
        expect(leaf.text).toBe(result);
    });

    it.each([
        'https:/|',
        'https://example.org/link|',
        'www.example.org/link|',
        'C:/link|',
        '../link|',
        'dir/sub/link|',
        '2026/12|',
        '3/4|',
        '一、|二',
        '转义\\/link|',
        '[/link|](a)',
        '[a](./link|)',
        '`echo /link|`',
        '前/ |后',
    ])('ignores literal slashes in %s', (source) => {
        trigger(source);
        expect(menu.status).toBe(false);
    });
});
