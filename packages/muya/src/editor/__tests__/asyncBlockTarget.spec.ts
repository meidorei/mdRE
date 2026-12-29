// @vitest-environment happy-dom
import type { IMuyaOptions } from '../../types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TaskListItem from '../../block/gfm/taskListItem';
import { pastePlainText } from '../../clipboard/paste';
import { Muya } from '../../muya';
import { createTextSelectionState } from '../../selection/state';
import { SelectionType } from '../../selection/types';
import { ParagraphFrontMenu } from '../../ui/paragraphFrontMenu';
import { ParagraphQuickInsertMenu } from '../../ui/paragraphQuickInsertMenu';

const { normalize } = vi.hoisted(() => ({ normalize: vi.fn() }));
vi.mock('../../utils/paste', async importOriginal => ({
    ...await importOriginal<typeof import('../../utils/paste')>(),
    normalizePastedHTML: normalize,
}));

const editors = new Set<Muya>();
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
function boot(options: Partial<IMuyaOptions> = {}, markdown = 'original\n\nkeep') {
    const host = document.createElement('div');
    document.body.append(host);
    const muya = new Muya(host, { markdown, ...options });
    muya.init({ focus: false });
    editors.add(muya);
    const target = muya.editor.scrollPage!.firstContentInDescendant()!;
    target.setCursor(target.text.length, target.text.length, true);
    muya.editor.activeContentBlock = target;
    return { muya, target };
}
afterEach(() => {
    for (const muya of editors) muya.destroy();
    editors.clear();
    normalize.mockReset();
});

describe('asynchronous block targets', () => {
    it('does not reopen a pending front menu over a retained paragraph after replacement', () => {
        vi.useFakeTimers();
        try {
            const { muya, target } = boot();
            const menu = new ParagraphFrontMenu(muya);
            const show = vi.spyOn(menu, 'show');
            const open = () => muya.eventCenter.emit('muya-front-menu', {
                reference: muya.domNode,
                block: target.parent,
            });
            open();
            expect(muya.replaceContent('changed\n\nkeep')).toBe(true);
            expect(muya.editor.scrollPage!.firstContentInDescendant()).toBe(target);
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
        const { muya, target } = boot({}, `${trigger}\n\nkeep`);
        const menu = new ParagraphQuickInsertMenu(muya);
        muya.eventCenter.emit('content-change', { block: target });
        expect(target.domNode!.hasAttribute('placeholder')).toBe(true);
        menu.hide();
        expect(muya.replaceContent('changed\n\nkeep')).toBe(true);
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        expect(first.text).toBe('changed');
        expect(first.domNode!.hasAttribute('placeholder')).toBe(false);
    });

    it.each(['remove', 'replace', 'read', 'destroy'] as const)('discards an upload after %s invalidates its target', async (action) => {
        const upload = deferred<string>();
        const { muya, target } = boot({ imageAction: () => upload.promise });
        const done = muya.editor.clipboard.pasteImage('/pending.png');
        expect(target.text).toContain('loading-');
        if (action === 'remove')
            target.parent!.remove();
        if (action === 'replace')
            muya.setContent('replacement');
        if (action === 'read')
            muya.setReadOnly(true);
        if (action === 'destroy') {
            muya.destroy();
            editors.delete(muya);
        }
        const before = target.text;
        upload.resolve('assets/completed.png');
        await done;
        expect(target.text).toBe(before);
        expect(!muya.isReadOnly && muya.isBlockInDocument(target)).toBe(false);
    });

    it('finishes an upload after locking and unlocking when the same target remains', async () => {
        const upload = deferred<string>();
        const { muya, target } = boot({ imageAction: () => upload.promise });
        const done = muya.editor.clipboard.pasteImage('/pending.png');
        muya.setReadOnly(true);
        muya.setReadOnly(false);
        expect(!muya.isReadOnly && muya.isBlockInDocument(target)).toBe(true);
        upload.resolve('assets/completed.png');
        await done;
        expect(target.text).toContain('![](assets/completed.png)');
        expect(target.text).not.toContain('loading-');
    });

    it('finishes an upload after ordinary edits even though the document revision changed', async () => {
        const upload = deferred<string>();
        const { muya, target } = boot({ imageAction: () => upload.promise });
        const done = muya.editor.clipboard.pasteImage('/pending.png');
        const next = muya.editor.scrollPage!.lastContentInDescendant()!;
        const revision = muya.editor.jsonState.revision;
        muya.transact(() => {
            next.text += '!';
        });
        expect(muya.editor.jsonState.revision).toBeGreaterThan(revision);
        upload.resolve('assets/completed.png');
        await done;
        expect(target.text).toBe('original![](assets/completed.png)');
        expect(next.text).toBe('keep!');
    });

    it('rejects a removed inner paragraph even when its outer block still exists', async () => {
        const upload = deferred<string>();
        const { muya, target } = boot({ imageAction: () => upload.promise }, '> first\n>\n> second');
        const outer = target.outMostBlock!;
        const done = muya.editor.clipboard.pasteImage('/pending.png');
        target.parent!.remove();
        expect(muya.isBlockInDocument(outer)).toBe(true);
        expect(muya.isBlockInDocument(target)).toBe(false);
        const before = target.text;
        upload.resolve('assets/completed.png');
        await done;
        expect(target.text).toBe(before);
    });

    it.each(['reload', 'replace', 'no image', 'move cursor'])('ignores a pending clipboard image after %s', async (action) => {
        const lookup = deferred<string>();
        const clipboardFilePath = vi.fn(() => lookup.promise);
        const imageAction = vi.fn(async () => 'assets/stale.png');
        const { muya, target } = boot({ clipboardFilePath, imageAction });
        const done = muya.editor.clipboard.pasteHandler(pasteEvent());
        expect(clipboardFilePath).toHaveBeenCalledOnce();
        if (action === 'reload') {
            muya.setContent('replacement');
        }
        else if (action === 'move cursor') {
            const next = muya.editor.scrollPage!.lastContentInDescendant()!;
            next.setCursor(0, 0, true);
        }
        else {
            muya.replaceContent('original\n\nchanged');
            expect(muya.isBlockInDocument(target)).toBe(true);
            target.setCursor(1, 4, true);
        }
        lookup.resolve(action === 'no image' ? '' : '/pending.png');
        await done;
        const expected = action === 'reload' ? 'replacement' : action === 'move cursor' ? 'original\n\nkeep' : 'original\n\nchanged';
        expect(muya.getMarkdown().trim()).toBe(expected);
        expect(imageAction).not.toHaveBeenCalled();
        expect(normalize).not.toHaveBeenCalled();
    });

    it('does not redirect an asynchronous clipboard read into another document', async () => {
        const read = deferred<string>();
        const { muya } = boot({ clipboardText: () => read.promise });
        const done = muya.editor.clipboard.pasteAsPlainText();
        muya.setContent('replacement');
        const next = muya.editor.scrollPage!.firstContentInDescendant()!;
        next.setCursor(0, 0, true);
        read.resolve('stale paste');
        await done;
        expect(muya.getMarkdown().trim()).toBe('replacement');
    });

    it('does not redirect a clipboard read when selection moves to another valid block', async () => {
        const read = deferred<string>();
        const { muya, target } = boot({ clipboardText: () => read.promise });
        const done = muya.editor.clipboard.pasteAsPlainText();
        const next = muya.editor.scrollPage!.lastContentInDescendant()!;
        next.setCursor(0, 0, true);
        expect(!muya.isReadOnly && muya.isBlockInDocument(target)).toBe(true);
        read.resolve('stale paste');
        await done;
        expect(muya.getMarkdown()).not.toContain('stale paste');
    });

    it.each(['read', 'image lookup', 'text lookup', 'normalize'])('leaves a new selection in the same block intact during %s', async (stage) => {
        const pending = deferred<string>();
        const imageAction = vi.fn(async () => 'assets/stale.png');
        const { muya, target } = boot({
            clipboardText: () => pending.promise,
            clipboardFilePath: () => stage === 'normalize' ? Promise.resolve('') : pending.promise,
            imageAction,
        }, 'ABCDE\n\nkeep');
        normalize.mockReturnValue(stage === 'normalize' ? pending.promise : Promise.resolve(''));
        const done = stage === 'read'
            ? muya.pasteAsPlainText()
            : muya.editor.clipboard.pasteHandler(pasteEvent(), 'x', '<b>x</b>');
        if (stage === 'normalize')
            await vi.waitFor(() => expect(normalize).toHaveBeenCalledOnce());
        target.setCursor(1, 4, true);
        expect(muya.getSelectedText()).toBe('BCD');
        const selection = muya.getSelectionState();
        const history = muya.getHistory();
        const change = vi.fn();
        muya.on('json-change', change);
        pending.resolve(stage === 'read' ? 'x' : stage === 'image lookup' ? '/pending.png' : '');
        await done;
        muya.flush();
        expect(muya.getMarkdown().trim()).toBe('ABCDE\n\nkeep');
        expect(muya.getSelectionState()).toEqual(selection);
        expect(muya.getHistory()).toEqual(history);
        expect(change).not.toHaveBeenCalled();
        expect(imageAction).not.toHaveBeenCalled();
        if (stage !== 'normalize')
            expect(normalize).not.toHaveBeenCalled();
    });

    it.each(['read', 'normalize'])('does not overwrite new text at the same offsets during %s', async (stage) => {
        const pending = deferred<string>();
        const { muya, target } = boot({ clipboardText: () => pending.promise }, 'ABCDE\n\nkeep');
        target.setCursor(1, 4, true);
        normalize.mockReturnValue(stage === 'normalize' ? pending.promise : Promise.resolve(''));
        const done = stage === 'read' ? muya.pasteAsPlainText() : pastePlainText(muya.editor.clipboard, 'x');
        muya.transact(() => {
            target.text = 'A123E';
            target.update();
        });
        target.setCursor(1, 4, true);
        const revision = muya.editor.jsonState.revision;
        pending.resolve(stage === 'read' ? 'x' : '');
        await done;
        expect(muya.getMarkdown().trim()).toBe('A123E\n\nkeep');
        expect(muya.getSelectedText()).toBe('123');
        expect(muya.editor.jsonState.revision).toBe(revision);
    });

    it('does not redirect an empty image lookup into a later text selection', async () => {
        const lookup = deferred<string>();
        const clipboardFilePath = vi.fn(() => lookup.promise);
        const raw = '![old](assets/old.png)';
        const markdown = `ABCDE ${raw}`;
        const { muya, target } = boot({ clipboardFilePath }, markdown);
        expect(muya.setSelection({
            kind: SelectionType.IMAGE,
            path: target.path,
            range: { start: markdown.indexOf(raw), end: markdown.length },
            raw,
        })).toBe(true);
        const done = muya.editor.clipboard.pasteHandler(pasteEvent());
        target.setCursor(1, 4, true);
        lookup.resolve('');
        await done;
        expect(clipboardFilePath).toHaveBeenCalledOnce();
        expect(normalize).not.toHaveBeenCalled();
        expect(muya.getMarkdown().trim()).toBe(markdown);
        expect(muya.getSelectedText()).toBe('BCD');
    });

    it.each(['focus', 'middle', 'unchanged'])('checks the cross-block selection before cutting on a delayed read (%s)', async (action) => {
        const read = deferred<string>();
        const { muya, target } = boot({ clipboardText: () => read.promise }, 'ABCDE\n\nmiddle\n\ntail');
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;
        const select = (offset: number) => muya.setSelection(createTextSelectionState(
            { block: target, path: target.path, offset: 1 },
            { block: last, path: last.path, offset },
        ));
        select(2);
        const done = muya.pasteAsPlainText();
        if (action === 'focus')
            select(3);
        if (action === 'middle') {
            muya.transact(() => {
                const middle = target.nextContentInContext()!;
                middle.text = 'changed';
                middle.update();
            });
            select(2);
        }
        const before = muya.getMarkdown().trim();
        const selection = muya.getSelectionState();
        normalize.mockResolvedValue('');
        read.resolve('x');
        await done;
        if (action === 'unchanged') {
            expect(muya.getMarkdown().trim()).toBe('Axil');
        }
        else {
            expect(muya.getMarkdown().trim()).toBe(before);
            expect(muya.getSelectionState()).toEqual(selection);
            expect(normalize).not.toHaveBeenCalled();
        }
    });

    it.each(['forward', 'backward', 'plain', 'image'])('commits a cross-block paste as one undoable replacement (%s)', async (mode) => {
        const pending = deferred<string>();
        const imageAction = vi.fn(() => pending.promise);
        const initial = 'ABCDE\n\nmiddle\n\ntail\n';
        const { muya, target } = boot({
            clipboardFilePath: async () => mode === 'image' ? '/pending.png' : '',
            imageAction,
        }, initial);
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;
        const start = { block: target, path: target.path, offset: 1 };
        const end = { block: last, path: last.path, offset: 2 };
        muya.setSelection(mode === 'backward' ? createTextSelectionState(end, start) : createTextSelectionState(start, end));
        const selection = muya.getSelectionState();
        const change = vi.fn();
        muya.on('json-change', change);
        normalize.mockReturnValue(pending.promise);
        const done = mode === 'plain'
            ? pastePlainText(muya.editor.clipboard, 'x')
            : muya.editor.clipboard.pasteHandler(pasteEvent(), 'x', '<b>x</b>');
        await vi.waitFor(() => expect(mode === 'image' ? imageAction : normalize).toHaveBeenCalledOnce());
        muya.flush();
        expect(muya.getMarkdown()).toBe(initial);
        expect(muya.getSelectionState()).toEqual(selection);
        expect(change).not.toHaveBeenCalled();
        pending.resolve(mode === 'image' ? 'assets/test.png' : mode === 'plain' ? '' : '<b>x</b>');
        await done;
        muya.flush();
        const result = mode === 'image' ? 'A![](assets/test.png)il\n' : mode === 'plain' ? 'Axil\n' : 'A**x**il\n';
        expect(muya.getMarkdown()).toBe(result);
        expect(change).toHaveBeenCalledOnce();
        muya.undo();
        expect(muya.getMarkdown()).toBe(initial);
        expect(muya.getSelectionState()).toEqual(selection);
        muya.redo();
        expect(muya.getMarkdown()).toBe(result);
    });

    it.each(['focus', 'middle', 'document', 'lookup', 'empty', 'error'])('leaves no partial cut on a cancelled cross-block paste (%s)', async (action) => {
        const pending = deferred<string>();
        const lookup = vi.fn(() => action === 'lookup' ? pending.promise : Promise.resolve(''));
        const initial = 'ABCDE\n\nmiddle\n\ntail\n';
        const { muya, target } = boot({ clipboardFilePath: lookup }, initial);
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;
        const select = () => muya.setSelection(createTextSelectionState(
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
        const done = muya.editor.clipboard.pasteHandler(pasteEvent(), 'x', '<b>x</b>');
        await vi.waitFor(() => expect(action === 'lookup' ? lookup : normalize).toHaveBeenCalledOnce());
        expect(muya.getMarkdown()).toBe(initial);
        if (action === 'focus' || action === 'lookup')
            target.setCursor(1, 1, true);
        if (action === 'document')
            muya.setContent('new document');
        if (action === 'middle') {
            muya.transact(() => {
                const middle = target.nextContentInContext()!;
                middle.text = 'changed';
                middle.update();
            });
            select();
        }
        const selection = muya.getSelectionState();
        const before = muya.getMarkdown();
        const history = muya.getHistory();
        const change = vi.fn();
        muya.on('json-change', change);
        pending.resolve(action === 'lookup' ? '/stale.png' : action === 'empty' ? '<span></span>' : '<b>x</b>');
        if (action === 'error')
            await expect(done).rejects.toThrow('conversion failed');
        else
            await done;
        muya.flush();
        expect(muya.getMarkdown()).toBe(before);
        expect(muya.getSelectionState()).toEqual(selection);
        expect(muya.getHistory()).toEqual(history);
        expect(change).not.toHaveBeenCalled();
    });

    it.each(['inside', 'outside'])('checks task state %s a pending paste even if the selected text is unchanged', async (where) => {
        const read = deferred<string>();
        const { muya, target } = boot({ clipboardText: () => read.promise }, 'first\n\n- [ ] item\n\nlast\n\n- [ ] after\n');
        const middle = target.nextContentInContext()!;
        const last = middle.nextContentInContext()!;
        const changed = where === 'inside' ? middle : last.nextContentInContext()!;
        const item = changed.closestBlock('task-list-item');
        if (!(item instanceof TaskListItem))
            throw new Error('Missing task');
        const select = () => muya.setSelection(createTextSelectionState(
            { block: target, path: target.path, offset: 2 },
            { block: last, path: last.path, offset: 2 },
        ));
        select();
        const selected = muya.getSelectedText();
        const done = muya.pasteAsPlainText();
        muya.transact(() => {
            item.checked = true;
        });
        select();
        expect(muya.getSelectedText()).toBe(selected);
        const updated = muya.getMarkdown();
        expect(updated).toContain(where === 'inside' ? '[x] item' : '[x] after');
        normalize.mockResolvedValue('');
        read.resolve('x');
        await done;
        expect(muya.getMarkdown()).toBe(where === 'inside' ? updated : 'fixst\n\n- [x] after\n');
    });

    it.each(['target', 'sibling', 'undo', 'redo'])('discards a clipboard read after %s replacement reuses the block', async (action) => {
        const read = deferred<string>();
        const { muya, target } = boot({ clipboardText: () => read.promise });
        const changed = action === 'sibling' ? 'original\n\nchanged' : 'replacement\n\nkeep';
        if (action === 'undo' || action === 'redo')
            muya.replaceContent(changed);
        if (action === 'redo')
            muya.undo();
        target.setCursor(1, 4, true);
        const done = muya.editor.clipboard.pasteAsPlainText();
        if (action === 'undo')
            muya.undo();
        else if (action === 'redo')
            muya.redo();
        else
            muya.replaceContent(changed);
        expect(muya.editor.scrollPage!.firstContentInDescendant()).toBe(target);
        target.setCursor(1, 4, true);
        const selection = muya.getSelectionState();
        const revision = muya.editor.jsonState.revision;
        read.resolve('stale paste');
        await done;
        expect(muya.getMarkdown().trim()).toBe(action === 'undo' ? 'original\n\nkeep' : changed);
        expect(muya.getSelectionState()).toEqual(selection);
        expect(muya.editor.jsonState.revision).toBe(revision);
        expect(normalize).not.toHaveBeenCalled();
    });

    it('allows a delayed paste after an ordinary edit to another paragraph', async () => {
        const read = deferred<string>();
        const { muya, target } = boot({ clipboardText: () => read.promise });
        const done = muya.editor.clipboard.pasteAsPlainText();
        const next = muya.editor.scrollPage!.lastContentInDescendant()!;
        muya.transact(() => {
            next.text += '!';
        });
        target.setCursor(target.text.length, target.text.length, true);
        normalize.mockResolvedValue('');
        read.resolve(' text');
        await done;
        expect(muya.getMarkdown().trim()).toBe('original text\n\nkeep!');
    });

    it('replaces the original selection when only another paragraph changes during normalization', async () => {
        const normalized = deferred<string>();
        normalize.mockReturnValue(normalized.promise);
        const { muya, target } = boot({}, 'ABCDE\n\nkeep');
        target.setCursor(1, 4, true);
        const done = pastePlainText(muya.editor.clipboard, 'x');
        expect(normalize).toHaveBeenCalledOnce();
        muya.transact(() => {
            const next = muya.editor.scrollPage!.lastContentInDescendant()!;
            next.text += '!';
        });
        target.setCursor(1, 4, true);
        normalized.resolve('');
        await done;
        expect(muya.getMarkdown().trim()).toBe('AxE\n\nkeep!');
    });

    it.each(['replacement', 'original\n\nchanged'])('discards normalization after replacing the document with %j', async (replacement) => {
        const normalized = deferred<string>();
        normalize.mockReturnValue(normalized.promise);
        const { muya } = boot();
        const done = pastePlainText(muya.editor.clipboard, 'stale paste');
        await vi.waitFor(() => expect(normalize).toHaveBeenCalled());
        muya.replaceContent(replacement);
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(0, 0, true);
        normalized.resolve('');
        await done;
        expect(muya.getMarkdown().trim()).toBe(replacement);
    });
});
