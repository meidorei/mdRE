import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canTurnInto, replaceBlockByLabel } from '../block/blockTransforms';
import { convertGithubAlert } from '../block/githubAlerts';
import { MyRE } from '../myre';
// @vitest-environment happy-dom
import { createTextSelectionState } from '../selection/state';
import { githubAlertBlockType } from '../utils/githubAlerts';

const instances: MyRE[] = [];
function boot(markdown: string, githubAlerts = true) {
    window.MYRE_VERSION = 'test';
    const host = document.createElement('div');
    document.body.append(host);
    const myRE = new MyRE(host, { markdown, githubAlerts });
    myRE.init();
    instances.push(myRE);
    return myRE;
}
function first(myRE: MyRE): Content {
    return myRE.editor.scrollPage!.firstContentInDescendant()!;
}
function enter(content: Content) {
    content.enterHandler(new KeyboardEvent('keydown', { key: 'Enter' }));
}
afterEach(() => {
    instances.splice(0).forEach(myRE => myRE.destroy());
    document.getSelection()?.removeAllRanges();
});

describe('gitHub Alert editing', () => {
    it.each(['application menu', 'front menu', 'quick insert', 'Enter'])('keeps unrelated blocks mounted through %s, undo and redo', (entry) => {
        const initial = entry === 'Enter' ? '> [!NOTE]' : entry === 'quick insert' ? '/note' : 'Body';
        const myRE = boot(`${initial}\n\nUntouched **bold** paragraph.`);
        const page = myRE.editor.scrollPage!;
        const sibling = page.lastChild!;
        const dom = sibling.domNode;
        const rebuild = vi.spyOn(page, 'updateState');
        const before = myRE.getState();
        first(myRE).setCursor(first(myRE).text.length, first(myRE).text.length, true);
        if (entry === 'Enter')
            enter(first(myRE));
        else if (entry === 'application menu')
            myRE.updateParagraph('github-alert NOTE');
        else if (entry === 'front menu')
            convertGithubAlert(page.firstChild as Parent, 'github-alert NOTE');
        else
            replaceBlockByLabel({ block: page.firstChild as Parent, myRE, label: 'github-alert NOTE' });

        const after = myRE.getState();
        expect(myRE.getHistory().stack.undo).toHaveLength(1);
        const unchanged = () => {
            expect(page.lastChild).toBe(sibling);
            expect(sibling.domNode).toBe(dom);
            expect(dom?.isConnected).toBe(true);
            expect(rebuild).not.toHaveBeenCalled();
            expect(myRE.getState()).toEqual(page.map(block => (block as Parent).getState()));
        };
        unchanged();
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        unchanged();
        myRE.redo();
        expect(myRE.getState()).toEqual(after);
        unchanged();
    });

    it('keeps queued typing and later edits separate from the local conversion', () => {
        const myRE = boot('Body\n\nUntouched');
        first(myRE).setCursor(0, 0, true);
        first(myRE).text = 'Earlier edit';
        first(myRE).update();
        myRE.updateParagraph('github-alert TIP');
        first(myRE).text = 'Later edit';
        first(myRE).update();
        myRE.flush();
        myRE.undo();
        expect(myRE.getMarkdown()).toContain('> Earlier edit');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('Earlier edit\n\nUntouched\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('Body\n\nUntouched\n');
    });

    it.each(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'])('creates %s and preserves the original inline markdown', (type) => {
        const myRE = boot('**Body** [link](https://example.com)');
        first(myRE).setCursor(2, 2, true);
        myRE.updateParagraph(`github-alert ${type}`);
        expect(githubAlertBlockType(myRE.editor.scrollPage!.firstChild as Parent)).toBe(type);
        expect(myRE.getMarkdown()).toBe(`> [!${type}]\n> **Body** [link](https://example.com)\n`);
        expect(first(myRE).text).toBe('**Body** [link](https://example.com)');
        expect(myRE.domNode.querySelector('.mu-alert-title')?.textContent).toBe(type[0] + type.slice(1).toLowerCase());
    });

    it('changes types, unwraps complex body blocks and undoes each conversion', () => {
        const myRE = boot('> [!NOTE]\n> Body\n>\n> - item\n>\n> ```js\n> code\n> ```');
        first(myRE).setCursor(1, 1, true);
        myRE.updateParagraph('github-alert WARNING');
        expect(myRE.getMarkdown()).toContain('[!WARNING]');
        myRE.updateParagraph('paragraph');
        expect(myRE.getState().map(state => state.name)).toEqual(['paragraph', 'bullet-list', 'code-block']);
        expect(myRE.getMarkdown()).not.toContain('[!');
        myRE.undo();
        expect(myRE.getMarkdown()).toContain('[!WARNING]');
        myRE.undo();
        expect(myRE.getMarkdown()).toContain('[!NOTE]');
    });

    it.each([
        '> [!NoTe]\n> Body',
        '> [!NOTE]\n>\n> Body',
        '> [!NOTE]\n> ```js\n> code\n> ```',
        '> [!NOTE]\n> - item',
        '> [!NOTE]\n> > nested',
    ])('preserves the body when reparsing after setting changes: %s', (markdown) => {
        const myRE = boot(markdown);
        const initial = myRE.getState()[0];
        if (initial.name !== 'github-alert')
            throw new Error('Expected an alert');
        myRE.setOptions({ githubAlerts: false }, true);
        expect(myRE.getState()[0].name).toBe('block-quote');
        expect(myRE.domNode.querySelector('.mu-github-alert')).toBeNull();
        expect(myRE.getMarkdown().startsWith(`${markdown.split('\n')[0]}\n`)).toBe(true);
        myRE.setOptions({ githubAlerts: true }, true);
        expect(myRE.getState()[0]).toMatchObject({ name: 'github-alert', children: initial.children });
        expect(myRE.domNode.querySelector('.mu-github-alert')).not.toBeNull();
    });

    it.each(['2. Body', '2. [ ] Body'])('preserves a first list starting above one through conversion and serialization: %s', (body) => {
        const myRE = boot(`> ${body}`);
        first(myRE).setCursor(0, 0, true);
        myRE.updateParagraph('github-alert NOTE');
        const state = myRE.getState()[0];
        expect(state.name).toBe('github-alert');
        if (state.name !== 'github-alert')
            throw new Error('Expected an alert');
        expect(myRE.editor.jsonState.markdownToState(myRE.getMarkdown())[0]).toMatchObject({ children: state.children });
        myRE.updateParagraph('github-alert WARNING');
        expect(myRE.editor.jsonState.markdownToState(myRE.getMarkdown())[0]).toMatchObject({ children: state.children });
    });

    it('toggles rendering without changing source', () => {
        const myRE = boot('Body');
        first(myRE).setCursor(2, 2, true);
        myRE.updateParagraph('github-alert TIP');
        const markdown = myRE.getMarkdown();
        myRE.setOptions({ githubAlerts: false }, true);
        expect(myRE.getMarkdown()).toBe(markdown);
        expect(myRE.domNode.querySelector('.mu-github-alert')).toBeNull();
        myRE.setOptions({ githubAlerts: true }, true);
        expect(myRE.domNode.querySelector('.mu-github-alert')).not.toBeNull();
    });

    it.each(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'])('upgrades [%s] on Enter, then exits an empty draft without stranding a marker', (type) => {
        const myRE = boot(`> [!${type}]`);
        const marker = first(myRE);
        marker.setCursor(marker.text.length, marker.text.length, true);
        enter(marker);
        myRE.flush();
        expect(myRE.domNode.querySelector('.mu-github-alert')).not.toBeNull();
        expect(first(myRE).text).toBe('');
        enter(first(myRE));
        myRE.flush();
        expect(myRE.getMarkdown()).not.toContain('[!');
        expect(myRE.getState()[0].name).toBe('paragraph');
    });

    it.each([
        { name: 'Shift+Enter', offset: 7, end: 7, event: { shiftKey: true } },
        { name: 'IME composition', offset: 7, end: 7, event: { isComposing: true } },
        { name: 'a caret inside the marker', offset: 3, end: 3, event: {} },
        { name: 'a selected marker', offset: 0, end: 7, event: {} },
    ])('keeps the quote during $name', ({ offset, end, event }) => {
        const myRE = boot('> [!NOTE]');
        const content = first(myRE);
        content.setCursor(offset, end, true);
        content.enterHandler(new KeyboardEvent('keydown', { key: 'Enter', ...event }));
        myRE.flush();
        expect(myRE.getState()[0].name).toBe('block-quote');
        expect(myRE.domNode.querySelector('.mu-github-alert')).toBeNull();
    });

    it.each(['block-quote', 'github-alert'] as const)('exits an empty middle paragraph without removing its %s siblings', (name) => {
        const myRE = boot('');
        const children = Array.from({ length: 3 }, () => ({ name: 'paragraph' as const, text: '' }));
        myRE.setContent(name === 'github-alert'
            ? [{ name, meta: { type: 'NOTE' }, children }]
            : [{ name, children }]);
        const container = myRE.editor.scrollPage!.firstChild as Parent;
        const content = (container.find(1) as Parent).firstContentInDescendant()!;
        content.setCursor(0, 0, true);
        enter(content);
        myRE.flush();
        expect(myRE.getState()).toMatchObject([
            { name, children: [{ name: 'paragraph', text: '' }] },
            { name: 'paragraph', text: '' },
            { name, children: [{ name: 'paragraph', text: '' }] },
        ]);
        expect(myRE.editor.selection.getTextSelection()?.anchor.path).toEqual([1, 'text']);
    });

    it('downgrades to a quote on Backspace and preserves the body', () => {
        const myRE = boot('> [!NOTE]\n> Body');
        const body = first(myRE);
        body.setCursor(0, 0, true);
        body.backspaceHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        expect(myRE.getMarkdown()).toBe('> Body\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('> [!NOTE]\n> Body\n');
    });

    it('copies the complete body as portable markdown but leaves a local selection local', () => {
        const myRE = boot('> [!NOTE]\n> Body');
        const body = first(myRE);
        body.setCursor(0, body.text.length, true);
        expect(myRE.editor.clipboard.getClipboardData().text).toBe('> [!NOTE]\n> Body\n');
        body.setCursor(1, 3, true);
        expect(myRE.editor.clipboard.getClipboardData().text).toBe('od');
    });

    it('copies an alert whose complete body is a code block without selecting its language input', () => {
        const myRE = boot('> [!NOTE]\n> ```js\n> code\n> ```');
        const code = myRE.editor.scrollPage!.lastContentInDescendant()!;
        code.setCursor(0, code.text.length, true);
        expect(myRE.editor.clipboard.getClipboardData().text).toBe(myRE.getMarkdown());
    });

    it.each(['blockquote', 'ul-bullet'])('keeps alerts as ordinary quotes when wrapped inside %s', (command) => {
        const myRE = boot('Before\n\n> [!NOTE]\n> Body');
        const page = myRE.editor.scrollPage!;
        const anchor = page.firstContentInDescendant()!;
        const focus = page.lastContentInDescendant()!;
        myRE.editor.selection.setSelection(
            createTextSelectionState(
                {
                    block: anchor,
                    path: anchor.path,
                    offset: 0,
                },
                {
                    block: focus,
                    path: focus.path,
                    offset: focus.text.length,
                },
            ),
        );
        myRE.updateParagraph(command);
        myRE.flush();
        expect(myRE.domNode.querySelector('.mu-github-alert')).toBeNull();
        expect(myRE.getMarkdown()).toContain('[!NOTE]');
        expect(myRE.getMarkdown()).toContain('Body');
    });

    it('cuts a partial multi-paragraph body and restores it with undo and redo', () => {
        const myRE = boot('> [!NOTE]\n> Alpha\n>\n> Beta\n>\n> Gamma');
        const before = myRE.getMarkdown();
        const anchor = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const focus = myRE.editor.scrollPage!.lastContentInDescendant()!;
        myRE.editor.selection.setSelection(
            createTextSelectionState(
                {
                    block: anchor,
                    path: anchor.path,
                    offset: 2,
                },
                {
                    block: focus,
                    path: focus.path,
                    offset: 2,
                },
            ),
        );
        myRE.editor.clipboard.cutHandler();
        myRE.flush();
        expect(myRE.getState()[0].name).toBe('github-alert');
        expect(first(myRE).text).toBe('Almma');
        const after = myRE.getMarkdown();
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(before);
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(after);
    });

    it('keeps nested markers literal and hides their creation entries', () => {
        const myRE = boot('- item\n\n  > [!NOTE]\n  > Body');
        const list = myRE.editor.scrollPage!.firstChild as Parent;
        expect(myRE.domNode.querySelector('.mu-github-alert')).toBeNull();
        expect(canTurnInto(list, 'github-alert NOTE')).toBe(false);
    });

    it('does not record a no-op type selection', () => {
        const myRE = boot('> [!NOTE]\n> Body');
        first(myRE).setCursor(1, 1, true);
        const history = myRE.getHistory();
        myRE.updateParagraph('github-alert NOTE');
        expect(myRE.getHistory().stack.undo).toEqual(history.stack.undo);
    });
    it('preserves a range inside nested body content when changing type and unwrapping', () => {
        const myRE = boot('> [!NOTE]\n> Body\n>\n> - first\n> - second');
        const content = myRE.editor.scrollPage!.lastContentInDescendant()!;
        content.setCursor(1, 4, true);
        myRE.updateParagraph('github-alert TIP');
        let selection = myRE.editor.selection.getTextSelection()!;
        expect(selection.anchor.block.text).toBe('second');
        expect([selection.anchor.offset, selection.focus.offset]).toEqual([1, 4]);
        myRE.updateParagraph('paragraph');
        selection = myRE.editor.selection.getTextSelection()!;
        expect(selection.anchor.block.text).toBe('second');
        expect([selection.anchor.offset, selection.focus.offset]).toEqual([1, 4]);
    });

    it('retains the ordinary cross-paragraph quote command when alerts are enabled', () => {
        const myRE = boot('Alpha\n\nBeta');
        const page = myRE.editor.scrollPage!;
        const anchor = page.firstContentInDescendant()!;
        const focus = page.lastContentInDescendant()!;
        myRE.editor.selection.setSelection(
            createTextSelectionState(
                {
                    block: anchor,
                    path: anchor.path,
                    offset: 0,
                },
                {
                    block: focus,
                    path: focus.path,
                    offset: focus.text.length,
                },
            ),
        );
        myRE.updateParagraph('blockquote');
        myRE.flush();
        expect(myRE.getState()).toMatchObject([{ name: 'block-quote', children: [{ text: 'Alpha' }, { text: 'Beta' }] }]);
    });

    it('copies a partial multi-paragraph body without joining paragraphs or inventing a type', () => {
        const myRE = boot('> [!NOTE]\n> Alpha\n>\n> Beta\n>\n> Gamma');
        const page = myRE.editor.scrollPage!;
        const anchor = page.firstContentInDescendant()!;
        const focus = page.lastContentInDescendant()!;
        myRE.editor.selection.setSelection(
            createTextSelectionState(
                {
                    block: anchor,
                    path: anchor.path,
                    offset: 2,
                },
                {
                    block: focus,
                    path: focus.path,
                    offset: 2,
                },
            ),
        );
        expect(myRE.editor.clipboard.getClipboardData().text).toBe('pha\n\nBeta\n\nGa\n');
    });
    it('keeps a reference link named !NOTE as body content when converting a quote', () => {
        const myRE = boot('> [!NOTE]\n> Body\n\n[!NOTE]: https://example.com');
        const quote = myRE.editor.scrollPage!.firstChild as Parent;
        expect(githubAlertBlockType(quote)).toBeNull();
        first(myRE).setCursor(0, 0, true);
        myRE.updateParagraph('github-alert WARNING');
        expect(myRE.getMarkdown()).toContain('> [!NOTE]\n> Body');
        expect(myRE.getMarkdown()).toContain('> [!WARNING]');
    });

    it.each([
        { name: 'fenced code', markdown: '```js\nalpha\nbeta\n```', text: 'alpha\nbeta' },
        { name: 'indented code', markdown: '    Body', text: 'Body' },
        { name: 'quote', markdown: '> Body', text: 'Body' },
        { name: 'bullet list', markdown: '- Body', text: 'Body' },
        { name: 'ordered list', markdown: '1. Body', text: 'Body' },
        { name: 'task list', markdown: '- [ ] Body', text: 'Body' },
        { name: 'ATX heading', markdown: '## Body', text: 'Body' },
        { name: 'setext heading', markdown: 'Body\n---', text: 'Body' },
    ])('unwraps the inner $name before downgrading the alert', ({ markdown, text }) => {
        const myRE = boot(`> [!NOTE]\n>\n${markdown.split('\n').map(line => `> ${line}`).join('\n')}\n>\n> Tail\n\nOutside`);
        const before = myRE.getState();
        const quote = myRE.editor.scrollPage!.firstChild as Parent;
        let content = (quote.find(0) as Parent).firstContentInDescendant()!;
        if (content.blockName === 'language-input')
            content = content.nextContentInContext()!;
        content.setCursor(0, 0, true);
        content.keydownHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        myRE.flush();
        expect(githubAlertBlockType(quote)).toBe('NOTE');
        expect(myRE.getState()).toMatchObject([
            { name: 'github-alert', children: [{ name: 'paragraph', text }, { text: 'Tail' }] },
            { name: 'paragraph', text: 'Outside' },
        ]);
        const after = myRE.getState();
        expect(myRE.editor.selection.getTextSelection()?.anchor.offset).toBe(0);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        myRE.redo();
        expect(myRE.getState()).toEqual(after);
        const paragraph = first(myRE);
        paragraph.setCursor(0, 0, true);
        paragraph.keydownHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        myRE.flush();
        expect(myRE.getMarkdown()).not.toContain('[!NOTE]');
        expect(myRE.getMarkdown()).toContain('Tail');
        expect(myRE.getMarkdown()).toContain('Outside');
        myRE.undo();
        expect(myRE.getState()).toEqual(after);
    });
});
