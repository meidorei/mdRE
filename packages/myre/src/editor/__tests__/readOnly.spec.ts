// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import CodeBlock from '../../block/commonMark/codeBlock';
import Frontmatter from '../../block/extra/frontmatter';
import TableBodyCell from '../../block/gfm/table/cell';
import * as locales from '../../locales';
import { MyRE } from '../../myre';

const editors: MyRE[] = [];
function boot(markdown: string, readOnly = false) {
    const host = document.createElement('div');
    document.body.append(host);
    const myRE = new MyRE(host, { markdown, readOnly });
    myRE.init({ focus: false });
    editors.push(myRE);
    return myRE;
}
afterEach(() => {
    for (const myRE of editors.splice(0)) {
        myRE.destroy();
        myRE.domNode.remove();
    }
    vi.restoreAllMocks();
});

describe('reading mode', () => {
    it('preserves editability across document loads without rewriting connected nodes', () => {
        const myRE = boot('First document');
        const observer = new MutationObserver(() => {});
        observer.observe(myRE.domNode, { attributes: true, subtree: true, attributeFilter: ['contenteditable'] });
        try {
            myRE.setContent('Second document\n\n| A | B |\n| --- | --- |\n| C | D |');
            expect(observer.takeRecords()).toHaveLength(0);
            expect(myRE.domNode.contentEditable).toBe('true');

            myRE.setReadOnly(true);
            expect(observer.takeRecords().length).toBeGreaterThan(0);
            myRE.setContent('Third document');
            expect(observer.takeRecords()).toHaveLength(0);
            expect(myRE.domNode.contentEditable).toBe('false');
            expect(myRE.domNode.querySelector('.mu-content')?.getAttribute('contenteditable')).toBe('false');

            myRE.setReadOnly(false);
            expect(myRE.domNode.contentEditable).toBe('true');
            expect(myRE.domNode.querySelector('.mu-content')?.getAttribute('contenteditable')).toBe('true');
        }
        finally {
            observer.disconnect();
        }
    });

    it.each(Object.values(locales))('refreshes reading labels and clipboard feedback in $name', async (locale) => {
        const myRE = boot('```js\nconst value = 1\n```', true);
        const markdown = myRE.getMarkdown();
        myRE.locale(locale);
        expect(myRE.domNode.getAttribute('aria-label')).toBe(locale.resource['Read-only document']);
        const button = myRE.domNode.querySelector<HTMLButtonElement>('.mu-code-copy')!;
        expect(button.getAttribute('aria-label')).toBe(locale.resource['Copy content']);
        myRE.setOptions({ clipboardWriteText: async () => true });
        button.click();
        await vi.waitFor(() => expect(button.getAttribute('aria-label')).toBe(locale.resource.Copied));
        myRE.setOptions({ clipboardWriteText: async () => false });
        button.click();
        await vi.waitFor(() => expect(button.getAttribute('aria-label')).toBe(locale.resource['Copy failed']));
        expect(myRE.getMarkdown()).toBe(markdown);
        myRE.setReadOnly(false);
        expect(myRE.domNode.getAttribute('aria-label')).toBe(locale.resource.Document);
    });

    it('leaves diagram images and links to the diagram preview handler', () => {
        const myRE = boot('Paragraph', true);
        const preview = vi.fn();
        const openLink = vi.fn();
        myRE.on('preview-image', preview);
        myRE.on('format-click', openLink);
        const diagram = document.createElement('div');
        diagram.className = 'mu-diagram-preview';
        diagram.innerHTML = '<a href="https://example.com"><img src="https://example.com/diagram.svg"></a>';
        myRE.domNode.append(diagram);
        const activateDiagram = vi.fn();
        diagram.addEventListener('click', activateDiagram);
        diagram.querySelector('img')!.click();
        expect(activateDiagram).toHaveBeenCalledTimes(1);
        expect(preview).not.toHaveBeenCalled();
        expect(openLink).not.toHaveBeenCalled();
    });

    it('copies heading anchors without previewing decorative images or offering them as document images', () => {
        const myRE = boot('# Heading', true);
        const preview = vi.fn();
        const copied = vi.fn();
        const context = vi.fn();
        myRE.on('preview-image', preview);
        myRE.on('heading-copy-link', copied);
        myRE.on('reading-context-menu', context);
        const icon = myRE.domNode.querySelector<HTMLImageElement>('.mu-copy-header-link img')!;
        icon.click();
        expect(copied).toHaveBeenCalledTimes(1);
        expect(preview).not.toHaveBeenCalled();
        icon.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        expect(context.mock.calls[0]?.[0].image).toBeUndefined();
    });

    it('detaches reading events and cancels pending link activation on destroy', () => {
        const myRE = boot('[link](https://example.com)', true);
        const link = myRE.domNode.querySelector<HTMLElement>('[role="link"]')!;
        const openLink = vi.fn();
        myRE.on('format-click', openLink);
        const root = myRE.domNode;
        vi.useFakeTimers();
        try {
            link.click();
            expect(vi.getTimerCount()).toBe(1);
            myRE.destroy();
            expect(vi.getTimerCount()).toBe(0);
            expect(myRE.eventCenter.events).toHaveLength(0);
            // Reattachment exposes listeners that would otherwise be masked by the connected-node guard.
            document.body.append(root);
            link.click();
            expect(vi.getTimerCount()).toBe(0);
            expect(root.dispatchEvent(new Event('beforeinput', { bubbles: true, cancelable: true }))).toBe(true);
            expect(root.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))).toBe(true);
            vi.advanceTimersByTime(300);
            expect(openLink).not.toHaveBeenCalled();
        }
        finally {
            vi.useRealTimers();
        }
    });

    it('locks leaf nodes and rejects commands and direct mutations without changing history', () => {
        const myRE = boot('**hello**\n\n- [ ] task', true);
        const before = myRE.getState();
        const history = myRE.getHistory();
        const change = vi.fn();
        myRE.on('json-change', change);
        myRE.editor.scrollPage!.firstContentInDescendant()!.text = 'replacement';
        myRE.insertParagraph();
        myRE.duplicate();
        myRE.updateParagraph('heading 1');
        myRE.undo();
        myRE.redo();
        myRE.flush();
        expect(myRE.getState()).toEqual(before);
        expect(myRE.getHistory()).toEqual(history);
        expect(change).not.toHaveBeenCalled();
        expect(myRE.domNode.querySelector('[contenteditable="true"]')).toBeNull();
        expect(myRE.domNode.querySelector('input[type="checkbox"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false);
        myRE.flush();
        expect(myRE.getState()).toEqual(before);
    });

    it('rejects setting the same language on a locked indented block without promoting it', () => {
        const myRE = boot('    const value = 1', true);
        const block = myRE.editor.scrollPage!.firstChild;
        expect(block).toBeInstanceOf(CodeBlock);
        if (!(block instanceof CodeBlock))
            throw new Error('Expected code block');
        const state = myRE.getState();
        const changed = vi.fn();
        myRE.on('json-change', changed);
        const language = block.lang;
        block.lang = language;
        block.lang = 'js';
        expect(myRE.getState()).toEqual(state);
        expect(block.meta.type).toBe('indented');
        expect(changed).not.toHaveBeenCalled();
    });

    it.each([
        ['code', '```js\nconst value = 1\n```'],
        ['frontmatter', '---\nkey: true\n---\n\nBody'],
    ])('initializes %s highlighting while locked without allowing same-language setter side effects', async (_, markdown) => {
        const myRE = boot(markdown, true);
        await vi.waitFor(() => expect(myRE.domNode.querySelectorAll('.mu-codeblock-content .token').length).toBeGreaterThan(0));
        const block = myRE.editor.scrollPage!.firstChild;
        if (!(block instanceof CodeBlock || block instanceof Frontmatter))
            throw new Error('Expected language-bearing block');
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        await new Promise(resolve => setTimeout(resolve, 0));
        const state = myRE.getState();
        const update = vi.spyOn(block.lastContentInDescendant()!, 'update');
        const language = block.lang;
        block.lang = language;
        block.lang = 'css';
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(update).not.toHaveBeenCalled();
        expect(myRE.getState()).toEqual(state);
    });

    it('rejects same-value alignment setters while locked', () => {
        const myRE = boot('| a |\n| :-: |\n| b |', true);
        const cell = myRE.editor.scrollPage!.firstContentInDescendant()!.parent;
        expect(cell).toBeInstanceOf(TableBodyCell);
        if (!(cell instanceof TableBodyCell))
            throw new Error('Expected table cell');
        cell.domNode!.dataset.align = 'sentinel';
        const alignment = cell.align;
        cell.align = alignment;
        expect(cell.domNode!.dataset.align).toBe('sentinel');
    });

    it('allows host reloads while retaining the lock and permits editing again after unlocking', () => {
        const myRE = boot('old', true);
        myRE.replaceContent('new');
        expect(myRE.getMarkdown()).toContain('new');
        expect(myRE.domNode.querySelector('[contenteditable="true"]')).toBeNull();
        myRE.setOptions({ readOnly: false });
        myRE.editor.scrollPage!.firstContentInDescendant()!.text = 'edited';
        myRE.flush();
        expect(myRE.getMarkdown()).toContain('edited');
    });

    it('preserves pending edits and permits valid targets again after lock/unlock', () => {
        const myRE = boot('original');
        const target = myRE.editor.scrollPage!.firstContentInDescendant()!;
        myRE.editor.scrollPage!.firstContentInDescendant()!.text = 'pending';
        myRE.setReadOnly(true);
        expect(myRE.getMarkdown()).toContain('pending');
        const history = myRE.getHistory();
        myRE.setReadOnly(false);
        expect(!myRE.isReadOnly && myRE.isBlockInDocument(target)).toBe(true);
        expect(myRE.getHistory()).toEqual(history);
        myRE.undo();
        expect(myRE.getMarkdown()).toContain('original');
    });

    it.each(['myRE', 'selection'] as const)('selects the whole reading document through %s without editing selection side effects', (entry) => {
        const myRE = boot('| a | b |\n| --- | --- |\n| c | d |\n\nLast paragraph', true);
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const last = myRE.editor.scrollPage!.lastContentInDescendant()!;
        const state = myRE.getState();
        const history = myRE.getHistory();
        const changed = vi.fn();
        myRE.on('selection-change', changed);
        const setSelection = vi.spyOn(myRE.editor.selection, 'setSelection');

        if (entry === 'myRE')
            myRE.selectAll();
        else
            myRE.editor.selection.selectAll();

        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(first.domNode);
        expect(range.startOffset).toBe(0);
        expect(range.endContainer).toBe(last.domNode);
        expect(range.endOffset).toBe(last.domNode!.childNodes.length);
        expect(myRE.editor.selection.table.hasSelection).toBe(false);
        expect(setSelection).not.toHaveBeenCalled();
        expect(changed).toHaveBeenCalledTimes(1);
        expect(changed.mock.lastCall?.[0]).toMatchObject({
            selection: {
                kind: 'text',
            },
            docChanged: false,
        });
        expect(myRE.getState()).toEqual(state);
        expect(myRE.getHistory()).toEqual(history);
    });

    it('copies Markdown through the existing clipboard pipeline while reading', () => {
        const myRE = boot('**hello** and [link](https://example.com)', true);
        myRE.selectAll();
        const copied = myRE.editor.clipboard.getClipboardData();
        expect(copied.text.trim()).toBe('**hello** and [link](https://example.com)');
        expect(copied.html).not.toContain('https://example.com)</');
        expect(myRE.getMarkdown()).toContain('**hello**');
    });
});
