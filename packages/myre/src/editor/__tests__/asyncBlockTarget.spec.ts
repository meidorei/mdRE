// @vitest-environment happy-dom
import type { IMyREOptions } from '../../types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TaskListItem from '../../block/gfm/taskListItem';
import { pastePlainText } from '../../clipboard/paste';
import { MyRE } from '../../myre';
import { createTextSelectionState } from '../../selection/state';
import { SelectionType } from '../../selection/types';
import { ParagraphFrontMenu } from '../../ui/paragraphFrontMenu';
import { ParagraphQuickInsertMenu } from '../../ui/paragraphQuickInsertMenu';

const { normalize } = vi.hoisted(() => ({ normalize: vi.fn() }));
vi.mock('../../utils/paste', async importOriginal => ({
    ...await importOriginal<typeof import('../../utils/paste')>(),
    normalizePastedHTML: normalize,
}));

const editors = new Set<MyRE>();
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}
function pasteEvent() {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'stale paste');
    return new ClipboardEvent('paste', { clipboardData });
}
function boot(options: Partial<IMyREOptions> = {}, markdown = 'original\n\nkeep') {
    const host = document.createElement('div');
    document.body.append(host);
    const myRE = new MyRE(host, { markdown, ...options });
    myRE.init({ focus: false });
    editors.add(myRE);
    const target = myRE.editor.scrollPage!.firstContentInDescendant()!;
    target.setCursor(target.text.length, target.text.length, true);
    myRE.editor.activeContentBlock = target;
    return { myRE, target };
}
afterEach(() => {
    for (const myRE of editors) myRE.destroy();
    editors.clear();
    normalize.mockReset();
});

describe('asynchronous block targets', () => {
    it('does not reopen a pending front menu over a retained paragraph after replacement', () => {
        vi.useFakeTimers();
        try {
            const { myRE, target } = boot();
            const menu = new ParagraphFrontMenu(myRE);
            const show = vi.spyOn(menu, 'show');
            const open = () => myRE.eventCenter.emit('myre-front-menu', {
                reference: myRE.domNode,
                block: target.parent,
            });
            open();
            expect(myRE.replaceContent('changed\n\nkeep')).toBe(true);
            expect(myRE.editor.scrollPage!.firstContentInDescendant()).toBe(target);
            vi.runOnlyPendingTimers();
            expect(show).not.toHaveBeenCalled();
            open();
            vi.runOnlyPendingTimers();
            expect(show).toHaveBeenCalledTimes(1);
            menu.hide();
        }
        finally {
            vi.useRealTimers();
        }
    });

    it.each(['/', '、'])('drops the %s quick-insert placeholder on source replacement', (trigger) => {
        const { myRE, target } = boot({}, `${trigger}\n\nkeep`);
        const menu = new ParagraphQuickInsertMenu(myRE);
        myRE.eventCenter.emit('content-change', { block: target });
        expect(target.domNode!.hasAttribute('placeholder')).toBe(true);
        menu.hide();
        expect(myRE.replaceContent('changed\n\nkeep')).toBe(true);
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        expect(first.text).toBe('changed');
        expect(first.domNode!.hasAttribute('placeholder')).toBe(false);
    });

    it.each(['remove', 'replace', 'read', 'destroy'] as const)('discards an upload after %s invalidates its target', async (action) => {
        const upload = deferred<string>();
        const { myRE, target } = boot({ imageAction: () => upload.promise });
        const done = myRE.editor.clipboard.pasteImage('/pending.png');
        expect(target.text).toContain('loading-');
        if (action === 'remove')
            target.parent!.remove();
        if (action === 'replace')
            myRE.setContent('replacement');
        if (action === 'read')
            myRE.setReadOnly(true);
        if (action === 'destroy') {
            myRE.destroy();
            editors.delete(myRE);
        }
        const before = target.text;
        upload.resolve('assets/completed.png');
        await done;
        expect(target.text).toBe(before);
        expect(!myRE.isReadOnly && myRE.isBlockInDocument(target)).toBe(false);
    });

    it('finishes an upload after locking and unlocking when the same target remains', async () => {
        const upload = deferred<string>();
        const { myRE, target } = boot({ imageAction: () => upload.promise });
        const done = myRE.editor.clipboard.pasteImage('/pending.png');
        myRE.setReadOnly(true);
        myRE.setReadOnly(false);
        expect(!myRE.isReadOnly && myRE.isBlockInDocument(target)).toBe(true);
        upload.resolve('assets/completed.png');
        await done;
        expect(target.text).toContain('![](assets/completed.png)');
        expect(target.text).not.toContain('loading-');
    });

    it('finishes an upload after ordinary edits even though the document revision changed', async () => {
        const upload = deferred<string>();
        const { myRE, target } = boot({ imageAction: () => upload.promise });
        const done = myRE.editor.clipboard.pasteImage('/pending.png');
        const next = myRE.editor.scrollPage!.lastContentInDescendant()!;
        const revision = myRE.editor.jsonState.revision;
        myRE.transact(() => {
            next.text += '!';
        });
        expect(myRE.editor.jsonState.revision).toBeGreaterThan(revision);
        upload.resolve('assets/completed.png');
        await done;
        expect(target.text).toBe('original![](assets/completed.png)');
        expect(next.text).toBe('keep!');
    });

    it('rejects a removed inner paragraph even when its outer block still exists', async () => {
        const upload = deferred<string>();
        const { myRE, target } = boot({ imageAction: () => upload.promise }, '> first\n>\n> second');
        const outer = target.outMostBlock!;
        const done = myRE.editor.clipboard.pasteImage('/pending.png');
        target.parent!.remove();
        expect(myRE.isBlockInDocument(outer)).toBe(true);
        expect(myRE.isBlockInDocument(target)).toBe(false);
        const before = target.text;
        upload.resolve('assets/completed.png');
        await done;
        expect(target.text).toBe(before);
    });

    it.each(['reload', 'replace', 'no image', 'move cursor'])('ignores a pending clipboard image after %s', async (action) => {
        const lookup = deferred<string>();
        const clipboardFilePath = vi.fn(() => lookup.promise);
        const imageAction = vi.fn(async () => 'assets/stale.png');
        const { myRE, target } = boot({ clipboardFilePath, imageAction });
        const done = myRE.editor.clipboard.pasteHandler(pasteEvent());
        expect(clipboardFilePath).toHaveBeenCalledOnce();
        if (action === 'reload') {
            myRE.setContent('replacement');
        }
        else if (action === 'move cursor') {
            const next = myRE.editor.scrollPage!.lastContentInDescendant()!;
            next.setCursor(0, 0, true);
        }
        else {
            myRE.replaceContent('original\n\nchanged');
            expect(myRE.isBlockInDocument(target)).toBe(true);
            target.setCursor(1, 4, true);
        }
        lookup.resolve(action === 'no image' ? '' : '/pending.png');
        await done;
        const expected = action === 'reload' ? 'replacement' : action === 'move cursor' ? 'original\n\nkeep' : 'original\n\nchanged';
        expect(myRE.getMarkdown().trim()).toBe(expected);
        expect(imageAction).not.toHaveBeenCalled();
        expect(normalize).not.toHaveBeenCalled();
    });

    it('does not redirect an asynchronous clipboard read into another document', async () => {
        const read = deferred<string>();
        const { myRE } = boot({ clipboardText: () => read.promise });
        const done = myRE.editor.clipboard.pasteAsPlainText();
        myRE.setContent('replacement');
        const next = myRE.editor.scrollPage!.firstContentInDescendant()!;
        next.setCursor(0, 0, true);
        read.resolve('stale paste');
        await done;
        expect(myRE.getMarkdown().trim()).toBe('replacement');
    });

    it('does not redirect a clipboard read when selection moves to another valid block', async () => {
        const read = deferred<string>();
        const { myRE, target } = boot({ clipboardText: () => read.promise });
        const done = myRE.editor.clipboard.pasteAsPlainText();
        const next = myRE.editor.scrollPage!.lastContentInDescendant()!;
        next.setCursor(0, 0, true);
        expect(!myRE.isReadOnly && myRE.isBlockInDocument(target)).toBe(true);
        read.resolve('stale paste');
        await done;
        expect(myRE.getMarkdown()).not.toContain('stale paste');
    });

    it.each(['read', 'image lookup', 'text lookup', 'normalize'])('leaves a new selection in the same block intact during %s', async (stage) => {
        const pending = deferred<string>();
        const imageAction = vi.fn(async () => 'assets/stale.png');
        const { myRE, target } = boot({
            clipboardText: () => pending.promise,
            clipboardFilePath: () => stage === 'normalize' ? Promise.resolve('') : pending.promise,
            imageAction,
        }, 'ABCDE\n\nkeep');
        normalize.mockReturnValue(stage === 'normalize' ? pending.promise : Promise.resolve(''));
        const done = stage === 'read'
            ? myRE.pasteAsPlainText()
            : myRE.editor.clipboard.pasteHandler(pasteEvent(), 'x', '<b>x</b>');
        if (stage === 'normalize')
            await vi.waitFor(() => expect(normalize).toHaveBeenCalledOnce());
        target.setCursor(1, 4, true);
        expect(myRE.getSelectedText()).toBe('BCD');
        const selection = myRE.getSelectionState();
        const history = myRE.getHistory();
        const change = vi.fn();
        myRE.on('json-change', change);
        pending.resolve(stage === 'read' ? 'x' : stage === 'image lookup' ? '/pending.png' : '');
        await done;
        myRE.flush();
        expect(myRE.getMarkdown().trim()).toBe('ABCDE\n\nkeep');
        expect(myRE.getSelectionState()).toEqual(selection);
        expect(myRE.getHistory()).toEqual(history);
        expect(change).not.toHaveBeenCalled();
        expect(imageAction).not.toHaveBeenCalled();
        if (stage !== 'normalize')
            expect(normalize).not.toHaveBeenCalled();
    });

    it.each(['read', 'normalize'])('does not overwrite new text at the same offsets during %s', async (stage) => {
        const pending = deferred<string>();
        const { myRE, target } = boot({ clipboardText: () => pending.promise }, 'ABCDE\n\nkeep');
        target.setCursor(1, 4, true);
        normalize.mockReturnValue(stage === 'normalize' ? pending.promise : Promise.resolve(''));
        const done = stage === 'read' ? myRE.pasteAsPlainText() : pastePlainText(myRE.editor.clipboard, 'x');
        myRE.transact(() => {
            target.text = 'A123E';
            target.update();
        });
        target.setCursor(1, 4, true);
        const revision = myRE.editor.jsonState.revision;
        pending.resolve(stage === 'read' ? 'x' : '');
        await done;
        expect(myRE.getMarkdown().trim()).toBe('A123E\n\nkeep');
        expect(myRE.getSelectedText()).toBe('123');
        expect(myRE.editor.jsonState.revision).toBe(revision);
    });

    it('does not redirect an empty image lookup into a later text selection', async () => {
        const lookup = deferred<string>();
        const clipboardFilePath = vi.fn(() => lookup.promise);
        const raw = '![old](assets/old.png)';
        const markdown = `ABCDE ${raw}`;
        const { myRE, target } = boot({ clipboardFilePath }, markdown);
        expect(myRE.setSelection({
            kind: SelectionType.IMAGE,
            path: target.path,
            range: { start: markdown.indexOf(raw), end: markdown.length },
            raw,
        })).toBe(true);
        const done = myRE.editor.clipboard.pasteHandler(pasteEvent());
        target.setCursor(1, 4, true);
        lookup.resolve('');
        await done;
        expect(clipboardFilePath).toHaveBeenCalledOnce();
        expect(normalize).not.toHaveBeenCalled();
        expect(myRE.getMarkdown().trim()).toBe(markdown);
        expect(myRE.getSelectedText()).toBe('BCD');
    });

    it.each(['focus', 'middle', 'unchanged'])('checks the cross-block selection before cutting on a delayed read (%s)', async (action) => {
        const read = deferred<string>();
        const { myRE, target } = boot({ clipboardText: () => read.promise }, 'ABCDE\n\nmiddle\n\ntail');
        const last = myRE.editor.scrollPage!.lastContentInDescendant()!;
        const select = (offset: number) => myRE.setSelection(createTextSelectionState(
            { block: target, path: target.path, offset: 1 },
            { block: last, path: last.path, offset },
        ));
        select(2);
        const done = myRE.pasteAsPlainText();
        if (action === 'focus')
            select(3);
        if (action === 'middle') {
            myRE.transact(() => {
                const middle = target.nextContentInContext()!;
                middle.text = 'changed';
                middle.update();
            });
            select(2);
        }
        const before = myRE.getMarkdown().trim();
        const selection = myRE.getSelectionState();
        normalize.mockResolvedValue('');
        read.resolve('x');
        await done;
        if (action === 'unchanged') {
            expect(myRE.getMarkdown().trim()).toBe('Axil');
        }
        else {
            expect(myRE.getMarkdown().trim()).toBe(before);
            expect(myRE.getSelectionState()).toEqual(selection);
            expect(normalize).not.toHaveBeenCalled();
        }
    });

    it.each(['forward', 'backward', 'plain', 'image'])('commits a cross-block paste as one undoable replacement (%s)', async (mode) => {
        const pending = deferred<string>();
        const imageAction = vi.fn(() => pending.promise);
        const initial = 'ABCDE\n\nmiddle\n\ntail\n';
        const { myRE, target } = boot({
            clipboardFilePath: async () => mode === 'image' ? '/pending.png' : '',
            imageAction,
        }, initial);
        const last = myRE.editor.scrollPage!.lastContentInDescendant()!;
        const start = { block: target, path: target.path, offset: 1 };
        const end = { block: last, path: last.path, offset: 2 };
        myRE.setSelection(mode === 'backward' ? createTextSelectionState(end, start) : createTextSelectionState(start, end));
        const selection = myRE.getSelectionState();
        const change = vi.fn();
        myRE.on('json-change', change);
        normalize.mockReturnValue(pending.promise);
        const done = mode === 'plain'
            ? pastePlainText(myRE.editor.clipboard, 'x')
            : myRE.editor.clipboard.pasteHandler(pasteEvent(), 'x', '<b>x</b>');
        await vi.waitFor(() => expect(mode === 'image' ? imageAction : normalize).toHaveBeenCalledOnce());
        myRE.flush();
        expect(myRE.getMarkdown()).toBe(initial);
        expect(myRE.getSelectionState()).toEqual(selection);
        expect(change).not.toHaveBeenCalled();
        pending.resolve(mode === 'image' ? 'assets/test.png' : mode === 'plain' ? '' : '<b>x</b>');
        await done;
        myRE.flush();
        const result = mode === 'image' ? 'A![](assets/test.png)il\n' : mode === 'plain' ? 'Axil\n' : 'A**x**il\n';
        expect(myRE.getMarkdown()).toBe(result);
        expect(change).toHaveBeenCalledOnce();
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(initial);
        expect(myRE.getSelectionState()).toEqual(selection);
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(result);
    });

    it.each(['focus', 'middle', 'document', 'lookup', 'empty', 'error'])('leaves no partial cut on a cancelled cross-block paste (%s)', async (action) => {
        const pending = deferred<string>();
        const lookup = vi.fn(() => action === 'lookup' ? pending.promise : Promise.resolve(''));
        const initial = 'ABCDE\n\nmiddle\n\ntail\n';
        const { myRE, target } = boot({ clipboardFilePath: lookup }, initial);
        const last = myRE.editor.scrollPage!.lastContentInDescendant()!;
        const select = () => myRE.setSelection(createTextSelectionState(
            { block: target, path: target.path, offset: 1 },
            { block: last, path: last.path, offset: 2 },
        ));
        select();
        normalize.mockImplementation(async () => {
            const html = await pending.promise;
            if (action === 'error')
                throw new Error('conversion failed');
            return html;
        });
        const done = myRE.editor.clipboard.pasteHandler(pasteEvent(), 'x', '<b>x</b>');
        await vi.waitFor(() => expect(action === 'lookup' ? lookup : normalize).toHaveBeenCalledOnce());
        expect(myRE.getMarkdown()).toBe(initial);
        if (action === 'focus' || action === 'lookup')
            target.setCursor(1, 1, true);
        if (action === 'document')
            myRE.setContent('new document');
        if (action === 'middle') {
            myRE.transact(() => {
                const middle = target.nextContentInContext()!;
                middle.text = 'changed';
                middle.update();
            });
            select();
        }
        const selection = myRE.getSelectionState();
        const before = myRE.getMarkdown();
        const history = myRE.getHistory();
        const change = vi.fn();
        myRE.on('json-change', change);
        pending.resolve(action === 'lookup' ? '/stale.png' : action === 'empty' ? '<span></span>' : '<b>x</b>');
        if (action === 'error')
            await expect(done).rejects.toThrow('conversion failed');
        else
            await done;
        myRE.flush();
        expect(myRE.getMarkdown()).toBe(before);
        expect(myRE.getSelectionState()).toEqual(selection);
        expect(myRE.getHistory()).toEqual(history);
        expect(change).not.toHaveBeenCalled();
    });

    it.each(['inside', 'outside'])('checks task state %s a pending paste even if the selected text is unchanged', async (where) => {
        const read = deferred<string>();
        const { myRE, target } = boot({ clipboardText: () => read.promise }, 'first\n\n- [ ] item\n\nlast\n\n- [ ] after\n');
        const middle = target.nextContentInContext()!;
        const last = middle.nextContentInContext()!;
        const changed = where === 'inside' ? middle : last.nextContentInContext()!;
        const item = changed.closestBlock('task-list-item');
        if (!(item instanceof TaskListItem))
            throw new Error('Missing task');
        const select = () => myRE.setSelection(createTextSelectionState(
            { block: target, path: target.path, offset: 2 },
            { block: last, path: last.path, offset: 2 },
        ));
        select();
        const selected = myRE.getSelectedText();
        const done = myRE.pasteAsPlainText();
        myRE.transact(() => {
            item.checked = true;
        });
        select();
        expect(myRE.getSelectedText()).toBe(selected);
        const updated = myRE.getMarkdown();
        expect(updated).toContain(where === 'inside' ? '[x] item' : '[x] after');
        normalize.mockResolvedValue('');
        read.resolve('x');
        await done;
        expect(myRE.getMarkdown()).toBe(where === 'inside' ? updated : 'fixst\n\n- [x] after\n');
    });

    it.each(['target', 'sibling', 'undo', 'redo'])('discards a clipboard read after %s replacement reuses the block', async (action) => {
        const read = deferred<string>();
        const { myRE, target } = boot({ clipboardText: () => read.promise });
        const changed = action === 'sibling' ? 'original\n\nchanged' : 'replacement\n\nkeep';
        if (action === 'undo' || action === 'redo')
            myRE.replaceContent(changed);
        if (action === 'redo')
            myRE.undo();
        target.setCursor(1, 4, true);
        const done = myRE.editor.clipboard.pasteAsPlainText();
        if (action === 'undo')
            myRE.undo();
        else if (action === 'redo')
            myRE.redo();
        else
            myRE.replaceContent(changed);
        expect(myRE.editor.scrollPage!.firstContentInDescendant()).toBe(target);
        target.setCursor(1, 4, true);
        const selection = myRE.getSelectionState();
        const revision = myRE.editor.jsonState.revision;
        read.resolve('stale paste');
        await done;
        expect(myRE.getMarkdown().trim()).toBe(action === 'undo' ? 'original\n\nkeep' : changed);
        expect(myRE.getSelectionState()).toEqual(selection);
        expect(myRE.editor.jsonState.revision).toBe(revision);
        expect(normalize).not.toHaveBeenCalled();
    });

    it('allows a delayed paste after an ordinary edit to another paragraph', async () => {
        const read = deferred<string>();
        const { myRE, target } = boot({ clipboardText: () => read.promise });
        const done = myRE.editor.clipboard.pasteAsPlainText();
        const next = myRE.editor.scrollPage!.lastContentInDescendant()!;
        myRE.transact(() => {
            next.text += '!';
        });
        target.setCursor(target.text.length, target.text.length, true);
        normalize.mockResolvedValue('');
        read.resolve(' text');
        await done;
        expect(myRE.getMarkdown().trim()).toBe('original text\n\nkeep!');
    });

    it('replaces the original selection when only another paragraph changes during normalization', async () => {
        const normalized = deferred<string>();
        normalize.mockReturnValue(normalized.promise);
        const { myRE, target } = boot({}, 'ABCDE\n\nkeep');
        target.setCursor(1, 4, true);
        const done = pastePlainText(myRE.editor.clipboard, 'x');
        expect(normalize).toHaveBeenCalledOnce();
        myRE.transact(() => {
            const next = myRE.editor.scrollPage!.lastContentInDescendant()!;
            next.text += '!';
        });
        target.setCursor(1, 4, true);
        normalized.resolve('');
        await done;
        expect(myRE.getMarkdown().trim()).toBe('AxE\n\nkeep!');
    });

    it('discards a pending paragraph run after switching to another document with the same anchor', async () => {
        const normalized = deferred<string>();
        normalize.mockReturnValue(normalized.promise);
        const { myRE, target } = boot();
        const input = Array.from({ length: 128 }, (_, i) => `过期段落 ${i}📝`).join('\n\n');
        const offset = target.text.length;
        const done = pastePlainText(myRE.editor.clipboard, input);
        expect(normalize).toHaveBeenCalledOnce();
        myRE.setContent('original\n\n新文档\n');
        const block = myRE.editor.scrollPage!.firstContentInDescendant()!;
        block.setCursor(offset, offset, true);
        const { jsonState, transactions } = myRE.editor;
        const before = jsonState.rawState;
        const revision = jsonState.revision;
        const changes = vi.fn();
        myRE.on('json-change', changes);
        normalized.resolve('');
        await done;
        myRE.flush();
        expect(transactions.candidateState).toBe(before);
        expect(jsonState.revision).toBe(revision);
        expect(changes).not.toHaveBeenCalled();
        expect(myRE.getHistory().stack.undo).toHaveLength(0);
        expect(myRE.getMarkdown()).toBe('original\n\n新文档\n');
    });

    it.each(['replacement', 'original\n\nchanged'])('discards normalization after replacing the document with %j', async (replacement) => {
        const normalized = deferred<string>();
        normalize.mockReturnValue(normalized.promise);
        const { myRE } = boot();
        const done = pastePlainText(myRE.editor.clipboard, 'stale paste');
        await vi.waitFor(() => expect(normalize).toHaveBeenCalled());
        myRE.replaceContent(replacement);
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(0, 0, true);
        normalized.resolve('');
        await done;
        expect(myRE.getMarkdown().trim()).toBe(replacement);
    });
});
