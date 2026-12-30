// @vitest-environment happy-dom
import type Format from '../block/base/format';
import type Parent from '../block/base/parent';
import type TaskListCheckbox from '../block/gfm/taskListCheckbox';
import type { IBulletListState, IOrderListState, ITaskListState } from '../state/types';
import * as json1 from 'ot-json1';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScrollPage } from '../block/scrollPage';
import { MyRE } from '../myre';
import { SelectionDirection } from '../selection/types';
import { asDoc } from '../state';
import { MarkdownToState } from '../state/markdownToState';
import ExportMarkdown from '../state/stateToMarkdown';
import { ChangeSource } from '../types';

type TList = IBulletListState | IOrderListState | ITaskListState;
const instances: MyRE[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    for (const myRE of instances.splice(0)) {
        myRE.destroy();
        myRE.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
    vi.restoreAllMocks();
});

function boot(markdown: string, preferLooseListItem = false, fancyLists = false) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, preferLooseListItem, fancyLists });
    instances.push(myRE);
    myRE.init();
    return myRE;
}

function expectLoose(myRE: MyRE, loose: boolean) {
    expect((myRE.getState()[0] as TList).meta.loose).toBe(loose);
    expect(myRE.domNode.querySelector('ul, ol')!.classList.contains('mu-tight-list')).toBe(!loose);
    const reopened = new MarkdownToState().generate(myRE.getMarkdown());
    expect((reopened[0] as TList).meta.loose).toBe(loose);
}

function parentAt(myRE: MyRE, path: (string | number)[]): Parent {
    const block = myRE.editor.scrollPage!.queryBlock(path);
    if (!block?.isParent())
        throw new Error('Expected a parent block');
    return block;
}

describe('list looseness across editing and history', () => {
    it('accounts for fancy-list separators when normalizing a containing item', () => {
        const myRE = boot('- parent\n  a. x\n', false, true);
        const before = myRE.getState();
        const owner = parentAt(myRE, [0, 'children', 0]);
        const [nested] = new MarkdownToState({ fancyLists: true }).generate('i. y\n');
        myRE.transact(() => {
            owner.append(ScrollPage.loadBlock(nested.name).create(myRE, nested), ChangeSource.User);
        });
        myRE.flush();
        expect((myRE.getState()[0] as TList).meta.loose).toBe(true);
        const markdown = myRE.getMarkdown();
        expect(markdown).toContain('\n  <!-- -->\n');
        const reopened = new MarkdownToState({ fancyLists: true }).generate(markdown);
        expect((reopened[0] as TList).meta.loose).toBe(true);
        expect(new ExportMarkdown({ fancyLists: true }).generate(reopened)).toBe(markdown);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(markdown);
    });

    it('does not export or reparse a nested task list when a checkbox is toggled', () => {
        const myRE = boot('- [ ] a\n  - nested\n- [ ] b\n');
        const parse = vi.spyOn(MarkdownToState.prototype, 'generate');
        const serialize = vi.spyOn(ExportMarkdown.prototype, 'generate');
        const checkbox = parentAt(myRE, [0, 'children', 1]).attachments.head as TaskListCheckbox;
        checkbox.update(true, ChangeSource.User);
        myRE.flush();
        expect((myRE.getState()[0] as ITaskListState).children[1].meta.checked).toBe(true);
        expect(parse).not.toHaveBeenCalled();
        expect(serialize).not.toHaveBeenCalled();
        expectLoose(myRE, false);
        myRE.undo();
        expect((myRE.getState()[0] as ITaskListState).children[1].meta.checked).toBe(false);
        expect(parentAt(myRE, [0, 'children', 1]).getState()).toEqual((myRE.getState()[0] as ITaskListState).children[1]);
        expect((checkbox.domNode as HTMLInputElement).checked).toBe(false);
        myRE.redo();
        expect((checkbox.domNode as HTMLInputElement).checked).toBe(true);
    });

    it.each([
        '- a\n- c\n',
        '1. a\n2. c\n',
        '- [ ] a\n- [x] c\n',
        '1. [ ] a\n2. [x] c\n',
    ])('inserts a paragraph and restores tightness with one undo: %s', (markdown) => {
        const myRE = boot(markdown);
        const before = myRE.getState();
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        myRE.insertParagraph('after', 'b');
        myRE.flush();

        expectLoose(myRE, true);
        const after = myRE.getState();
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        expectLoose(myRE, false);
        myRE.redo();
        expect(myRE.getState()).toEqual(after);
        expectLoose(myRE, true);
    });

    it('normal Enter stays tight, while joining items into two paragraphs becomes loose', () => {
        const myRE = boot('- a\n- c\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        first.setCursor(1, 1, true);
        first.enterHandler(new KeyboardEvent('keydown', { key: 'Enter' }));
        myRE.flush();
        expectLoose(myRE, false);
        myRE.editor.history.cutoff();

        const empty = myRE.editor.selection.anchorBlock!;
        empty.backspaceHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        const second = myRE.editor.selection.anchorBlock!;
        second.text = 'b';
        myRE.flush();
        expectLoose(myRE, true);
        myRE.undo();
        expectLoose(myRE, false);
        myRE.redo();
        expectLoose(myRE, true);
    });

    it('rechecks a new paragraph when typing starts in a later transaction', () => {
        const myRE = boot('- a\n- c\n');
        parentAt(myRE, [0, 'children', 1]).firstContentInDescendant()!.setCursor(1, 1, true);
        myRE.insertParagraph('after');
        myRE.flush();
        expectLoose(myRE, false);
        const beforeTyping = myRE.getState();
        myRE.editor.history.cutoff();
        const second = parentAt(myRE, [0, 'children', 1, 'children', 1]).firstContentInDescendant()!;
        second.text = 'b';
        myRE.flush();
        expectLoose(myRE, true);
        myRE.undo();
        expect(myRE.getState()).toEqual(beforeTyping);
        expectLoose(myRE, false);
        myRE.redo();
        expectLoose(myRE, true);
    });

    it('normalizes an API operation and includes its metadata in the same history entry', () => {
        const myRE = boot('- a\n- c\n');
        const before = myRE.getState();
        myRE.editor.updateContents(
            json1.insertOp([0, 'children', 0, 'children', 1], asDoc({ name: 'paragraph', text: 'b' })),
            null,
            ChangeSource.User,
        );
        expectLoose(myRE, true);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        expectLoose(myRE, false);
        myRE.redo();
        expectLoose(myRE, true);
    });

    it('keeps a fenced code insertion tight', () => {
        const myRE = boot('- a\n- c\n');
        myRE.editor.updateContents(
            json1.insertOp([0, 'children', 0, 'children', 1], asDoc({
                name: 'code-block',
                meta: { type: 'fenced', lang: '' },
                text: 'x',
            })),
            null,
            ChangeSource.User,
        );
        expectLoose(myRE, false);
    });

    it.each([
        '- a\n- [ ] task\n- end\n',
        '1. a\n2. [ ] task\n3. end\n',
    ])('promotes every run of a mixed plain and task list: %s', (markdown) => {
        const myRE = boot(markdown);
        const before = myRE.getState();
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        myRE.insertParagraph('after', 'b');
        myRE.flush();
        expect(myRE.getState().map(state => (state as TList).meta.loose)).toEqual([true, true, true]);
        expect(myRE.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(0);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        expect(myRE.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(3);
        myRE.redo();
        expect(myRE.getState().map(state => (state as TList).meta.loose)).toEqual([true, true, true]);
    });

    it('updates newly adjacent logical lists when their separating paragraph is removed', () => {
        const myRE = boot('- a\n\n- b\n\nseparator\n\n- c\n- d\n');
        const before = myRE.getState();
        myRE.editor.updateContents(json1.removeOp([1]), null, ChangeSource.User);
        expect(myRE.getState().map(state => (state as TList).meta.loose)).toEqual([true, true]);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        expect(myRE.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(1);
    });

    it('reconciles surrounding lists when typing converts a paragraph to a loose list (#831)', () => {
        const myRE = boot('- a\n- b\n\n-zar\n\n- c\n- d\n', true);
        const before = myRE.getState();
        const content = parentAt(myRE, [1]).firstContentInDescendant()! as Format;
        content.setCursor(1, 1, true);
        content.text = '- zar';
        content.checkInlineUpdate();
        myRE.flush();
        expect(myRE.getState().every(state => (state as TList).meta.loose)).toBe(true);
        expect(myRE.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(0);
        expect((new MarkdownToState().generate(myRE.getMarkdown())[0] as TList).meta.loose).toBe(true);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
    });

    it.each([
        ['- a\n- b\n- c\n', false],
        ['- a\n\n- b\n\n- c\n', true],
        ['1. a\n2. b\n3. c\n', false],
        ['1. a\n\n2. b\n\n3. c\n', true],
    ] as const)('inherits existing spacing when converting an item to a task: %s', (markdown, loose) => {
        const myRE = boot(markdown, !loose);
        const before = myRE.getState();
        const content = parentAt(myRE, [0, 'children', 1]).firstContentInDescendant()! as Format;
        content.setCursor(1, 1, true);
        content.text = '[ ] b';
        content.checkInlineUpdate();
        myRE.flush();
        const states = myRE.getState();
        expect(states.map(state => (state as TList).meta.loose)).toEqual([loose, loose, loose]);
        const reopened = new MarkdownToState().generate(myRE.getMarkdown());
        const spacing = (list: TList) => ({ name: list.name, loose: list.meta.loose });
        expect((reopened as TList[]).map(spacing)).toEqual((states as TList[]).map(spacing));
        expect(myRE.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(loose ? 0 : 3);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
    });

    it('keeps lists with different markers independent', () => {
        const myRE = boot('- a\n- c\n\n* other\n* end\n');
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        myRE.insertParagraph('after', 'b');
        myRE.flush();
        expect(myRE.getState().map(state => (state as TList).meta.loose)).toEqual([true, false]);
        expect(new MarkdownToState().generate(myRE.getMarkdown())).toEqual(myRE.getState());
    });

    it('does not promote an outer list when only its nested list needs loose spacing', () => {
        const myRE = boot('- outer\n  - a\n  - c\n- end\n');
        const nested = parentAt(myRE, [0, 'children', 0, 'children', 1]);
        nested.firstContentInDescendant()!.setCursor(1, 1, true);
        myRE.insertParagraph('after', 'b');
        myRE.flush();
        const outer = myRE.getState()[0] as TList;
        const inner = outer.children[0].children[1] as TList;
        expect(outer.meta.loose).toBe(false);
        expect(inner.meta.loose).toBe(true);
        expect(new MarkdownToState().generate(myRE.getMarkdown())).toEqual(myRE.getState());
    });

    it.each([
        ['- a\n\n- c\n', true],
        ['- a\n  ```\n  x\n  ```\n- c\n', false],
    ] as const)('preserves spacing without parsing ordinary text edits: %s', (markdown, loose) => {
        const myRE = boot(markdown);
        const parse = vi.spyOn(MarkdownToState.prototype, 'generate');
        myRE.editor.scrollPage!.firstContentInDescendant()!.text = 'changed';
        myRE.flush();
        expect(parse).not.toHaveBeenCalled();
        expectLoose(myRE, loose);
    });

    it('does not let the menu force an unrepresentable tight list', () => {
        const myRE = boot('- a\n\n  b\n\n- c\n');
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        myRE.updateParagraph('loose-list-item');
        myRE.flush();
        expectLoose(myRE, true);
    });

    it('applies normalization only after a complete batch of moves', () => {
        const myRE = boot('- a\n- c\n');
        const first = parentAt(myRE, [0, 'children', 0]);
        const block = parentAt(myRE, [0, 'children', 1, 'children', 0]).clone();
        first.append(block, ChangeSource.User);
        block.remove();
        myRE.flush();
        expectLoose(myRE, false);
    });

    it('toggles every run of a mixed logical list through the menu', () => {
        const myRE = boot('- a\n\n- [ ] task\n\n- end\n');
        const before = myRE.getState();
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        myRE.updateParagraph('loose-list-item');
        myRE.flush();
        expect(myRE.getState().map(state => (state as TList).meta.loose)).toEqual([false, false, false]);
        expect(myRE.getMarkdown()).toBe('- a\n- [ ] task\n- end\n');
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        expect(myRE.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(0);
        myRE.redo();
        expect(myRE.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(3);
    });

    it('reconciles looseness after pasting a loose list into a tight list', async () => {
        const myRE = boot('- a\n- b\n- c\n');
        const before = myRE.getState();
        const block = parentAt(myRE, [0, 'children', 1]).firstContentInDescendant()!;
        block.setCursor(1, 1, true);
        const path = block.path;
        const selection = vi.spyOn(myRE.editor.selection, 'getTextSelection').mockImplementation(() => ({
            anchor: { offset: 1, block, path },
            focus: { offset: 1, block, path },
            isCollapsed: true,
            isSelectionInSameBlock: true,
            direction: SelectionDirection.FORWARD,

        }));
        const event = {
            preventDefault() {},
            stopPropagation() {},
            clipboardData: { getData: () => '', files: [], items: [] },
        } as unknown as ClipboardEvent;
        await myRE.editor.clipboard.pasteHandler(event, '- d\n\n- e\n', '');
        selection.mockRestore();
        myRE.flush();
        const states = myRE.getState();
        expect(myRE.getMarkdown()).toContain('bd');
        expect(myRE.getMarkdown()).toContain('e');
        const reopened = new MarkdownToState().generate(myRE.getMarkdown());
        expect(reopened).toEqual(states);
        const loose = (states[0] as TList).meta.loose;
        for (const list of states as TList[])
            expect(list.meta.loose).toBe(loose);
        expect(myRE.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(loose ? 0 : states.length);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
    });

    it('rechecks boundaries when editing HTML changes its termination rule', () => {
        const myRE = boot('- a\n  <!-- x -->\n  body\n- c\n');
        const before = myRE.getState();
        const html = myRE.editor.scrollPage!.queryBlock([0, 'children', 0, 'children', 1, 'text'])!;
        if (!html.isContent())
            throw new Error('Expected HTML content');
        html.text = '<div>x</div>';
        myRE.flush();
        expectLoose(myRE, true);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        expectLoose(myRE, false);
    });
});
