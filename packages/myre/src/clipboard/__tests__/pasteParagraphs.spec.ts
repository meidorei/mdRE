// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';
import { SelectionType } from '../../selection/types';
import { MarkdownToState } from '../../state/markdownToState';
import { pastePlainText } from '../paste';

const editors: MyRE[] = [];

function open(markdown: string) {
    const host = document.body.appendChild(document.createElement('div'));
    const myRE = new MyRE(host, { markdown, groupParagraphs: true, preferLooseListItem: false });
    editors.push(myRE);
    myRE.init({ focus: false });
    return myRE;
}

afterEach(() => {
    vi.restoreAllMocks();
    for (const myRE of editors.splice(0)) {
        myRE.destroy();
        myRE.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
});

function checkTree(myRE: MyRE, markdown: string) {
    const page = myRE.editor.scrollPage!;
    expect(myRE.getMarkdown()).toBe(markdown);
    const state = myRE.getState();
    expect(page.children.map(block => block.isParent() && block.getState())).toEqual(state);
    expect(new MarkdownToState(myRE.options).generate(markdown)).toEqual(state);
}

describe('pasting consecutive paragraphs', () => {
    it('does not preview the anchor alone when pasting plain paragraphs into a list', async () => {
        const myRE = open('- 前后\n- 尾\n');
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const preview = vi.spyOn(myRE.editor.jsonState, 'preview');
        const lines = Array.from({ length: 64 }, (_, i) => `中文 📝 ${i}`);
        await pastePlainText(myRE.editor.clipboard, lines.join('\n\n'));
        expect(preview.mock.calls.length).toBeLessThanOrEqual(2);
        const pasted = `- 前${lines.join('\n\n  ')}后\n\n- 尾\n`;
        checkTree(myRE, pasted);
        myRE.undo();
        checkTree(myRE, '- 前后\n- 尾\n');
        myRE.redo();
        checkTree(myRE, pasted);
    });

    it.each(['- ', '- [x] '])('places the caret in a %j item only after the list has its final spacing', async (marker) => {
        const original = `${marker}前后\n${marker}尾\n`;
        const myRE = open(original);
        const { selection, scrollPage } = myRE.editor;
        scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const before = myRE.getSelectionState();
        const seen: boolean[] = [];
        const set = selection.setSelection.bind(selection);
        vi.spyOn(selection, 'setSelection').mockImplementation((state) => {
            seen.push(!!myRE.domNode.querySelector('.mu-tight-list'));
            return set(state);
        });
        await pastePlainText(myRE.editor.clipboard, '一\n\n二📝');
        expect(seen).toEqual([false]);
        const point = { path: [0, 'children', 0, 'children', 1, 'text'], offset: 3 };
        const after = { kind: SelectionType.TEXT, anchor: point, focus: point };
        expect(myRE.getSelectionState()).toEqual(after);
        myRE.undo();
        expect(myRE.getSelectionState()).toEqual(before);
        checkTree(myRE, original);
        myRE.redo();
        expect(myRE.getSelectionState()).toEqual(after);
        expect(myRE.domNode.querySelector('.mu-tight-list')).toBeNull();
    });

    it('publishes the final caret when an already loose list needs no correction', async () => {
        const myRE = open('- 前后\n\n- 尾\n');
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const positions: ReturnType<MyRE['getSelectionState']>[] = [];
        myRE.on('json-change', () => positions.push(myRE.getSelectionState()));
        await pastePlainText(myRE.editor.clipboard, '一\n\n二📝');
        const point = { path: [0, 'children', 0, 'children', 1, 'text'], offset: 3 };
        expect(positions).toEqual([{ kind: SelectionType.TEXT, anchor: point, focus: point }]);
        checkTree(myRE, '- 前一\n\n  二📝后\n\n- 尾\n');
    });

    it('keeps the right-hand group intact when pasting a long run at a group boundary', async () => {
        const lines = Array.from({ length: 1050 }, (_, i) => `line ${i}`);
        const myRE = open(lines.join('\n\n'));
        const [left, right] = myRE.domNode.querySelectorAll('.mu-paragraph-group');
        const edge = left.childElementCount;
        const original = [...right.children];
        const anchor = myRE.editor.scrollPage!.find(edge - 1);
        if (!anchor?.isParent())
            throw new Error('Missing paste anchor');
        const offset = lines[edge - 1].length;
        anchor.lastContentInDescendant()!.setCursor(offset, offset, true);
        const input = Array.from({ length: 512 }, (_, i) => `粘贴 ${i}`);
        const verify = () => {
            expect(right.childElementCount).toBe(original.length);
            expect(original.every((node, i) => right.children[i] === node)).toBe(true);
            const actual = [...myRE.domNode.querySelectorAll('.mu-paragraph-content')].map(node => node.textContent);
            expect(actual).toEqual([...lines.slice(0, edge - 1), lines[edge - 1] + input[0], ...input.slice(1), ...lines.slice(edge)]);
        };
        await pastePlainText(myRE.editor.clipboard, input.join('\n\n'));
        verify();
        myRE.undo();
        checkTree(myRE, `${lines.join('\n\n')}\n`);
        myRE.redo();
        verify();
    });

    it.each([3, 512])('enqueues one text edit and one insertion for a %i-paragraph paste', async (count) => {
        const tail = '\n\n## 收起\n\n正文\n';
        const myRE = open(`AB${tail}`);
        const fold = [{ path: [1], end: 2 }];
        myRE.setHeadingFoldState(fold);
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const enqueue = vi.spyOn(myRE.editor.transactions, 'enqueue');
        const preview = vi.spyOn(myRE.editor.jsonState, 'preview');
        const input = Array.from({ length: count }, (_, i) => `段落 ${i}`).join('\n\n');
        await pastePlainText(myRE.editor.clipboard, input);
        expect(enqueue).toHaveBeenCalledTimes(2);
        // Rendering and committing may each need a preview, independent of the run length.
        expect(preview.mock.calls.length).toBeLessThanOrEqual(3);
        expect(myRE.getHistory().stack.undo).toHaveLength(1);
        const moved = [{ path: [count], end: count + 1 }];
        checkTree(myRE, `A${input}B${tail}`);
        expect(myRE.getHeadingFoldState()).toEqual(moved);
        myRE.undo();
        checkTree(myRE, `AB${tail}`);
        expect(myRE.getHeadingFoldState()).toEqual(fold);
        myRE.redo();
        checkTree(myRE, `A${input}B${tail}`);
        expect(myRE.getHeadingFoldState()).toEqual(moved);
    });

    it('restores a backward range across layout groups and redoes at the UTF-16 seam', async () => {
        const lines = Array.from({ length: 1050 }, (_, i) => `第${i}段 📝`);
        const original = `${lines.join('\n\n')}\n`;
        const myRE = open(original);
        const first = myRE.domNode.querySelector('.mu-paragraph-group')!.childElementCount;
        const start = first - 2;
        const end = first + 1;
        const before = {
            kind: SelectionType.TEXT,
            anchor: { path: [end, 'text'], offset: 2 },
            focus: { path: [start, 'text'], offset: 1 },
        } as const;
        expect(myRE.setSelection(before)).toBe(true);
        const change = vi.fn();
        myRE.on('json-change', change);
        const paragraphs = Array.from({ length: 220 }, (_, i) => `p${i}👩‍💻`);
        const input = paragraphs.join('\n\n');
        const inserted = lines[start].slice(0, 1) + input + lines[end].slice(2);
        const updated = [...lines.slice(0, start), inserted, ...lines.slice(end + 1)];
        const expected = `${updated.join('\n\n')}\n`;
        const seam = { path: [start + paragraphs.length - 1, 'text'], offset: paragraphs.at(-1)!.length };
        const after = { kind: SelectionType.TEXT, anchor: seam, focus: seam };
        const check = () => {
            checkTree(myRE, expected);
            expect(myRE.getSelectionState()).toEqual(after);
            const nodes = myRE.domNode.querySelectorAll('p');
            const page = myRE.editor.scrollPage!;
            expect(nodes).toHaveLength(page.length());
            expect(Array.from(nodes).every((node, i) => page.find(i)?.domNode === node)).toBe(true);
        };

        await pastePlainText(myRE.editor.clipboard, input);
        expect(change).toHaveBeenCalledOnce();
        check();
        myRE.undo();
        checkTree(myRE, original);
        expect(myRE.getSelectionState()).toEqual(before);
        myRE.redo();
        check();
    });

    it('refreshes earlier and existing references when a definition is pasted, undone and redone', async () => {
        const original = 'AB\n\n[旁边][REF]\n';
        const myRE = open(original);
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const input = '首段\n\n[文档][ref]\n\n[ref]: ./docs/notes.md\n\n尾段';
        const links = () => Array.from(myRE.domNode.querySelectorAll('.mu-paragraph-content a'), node => node.getAttribute('href'));
        const check = () => {
            checkTree(myRE, original.replace('AB', `A${input}B`));
            expect(links()).toEqual(['./docs/notes.md', './docs/notes.md']);
        };
        expect(links()).toEqual([]);
        await pastePlainText(myRE.editor.clipboard, input);
        check();
        myRE.undo();
        checkTree(myRE, original);
        expect(links()).toEqual([]);
        myRE.redo();
        check();
    });

    it('uses the next definition after undo without following a label inside its title', async () => {
        const original = 'AB\n\n[文档][ref]\n\n[REF]: ./old.md "[ref]"\n';
        const myRE = open(original);
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const link = () => myRE.domNode.querySelector('.mu-paragraph-content a')?.getAttribute('href');
        expect(link()).toBe('./old.md');
        await pastePlainText(myRE.editor.clipboard, '首段\n\n[ref]: ./new.md\n\n尾段');
        expect(link()).toBe('./new.md');
        myRE.undo();
        checkTree(myRE, original);
        expect(link()).toBe('./old.md');
        myRE.redo();
        expect(link()).toBe('./new.md');
    });

    it('refreshes references followed by a colon without treating them as definitions', async () => {
        const original = 'AB\n\n[文档][ref]: notes\n\nSee [ref]: second\n\n[REF]: ./old.md "[ref]"\n';
        const myRE = open(original);
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const links = () => Array.from(myRE.domNode.querySelectorAll('.mu-paragraph-content a'), node => node.getAttribute('href'));
        const content = '首段\n\n[ref]: ./new.md\n\n尾段';
        expect(links()).toEqual(['./old.md', './old.md']);
        await pastePlainText(myRE.editor.clipboard, content);
        checkTree(myRE, original.replace('AB', `A${content}B`));
        expect(links()).toEqual(['./new.md', './new.md']);
        myRE.undo();
        checkTree(myRE, original);
        expect(links()).toEqual(['./old.md', './old.md']);
        myRE.redo();
        expect(links()).toEqual(['./new.md', './new.md']);
    });

    it('refreshes Unicode-folded references across paste and history', async () => {
        const original = 'AB\n\n[说明][Straße   文档]\n\n[另一个][STRASSE 文档]\n';
        const myRE = open(original);
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const links = () => Array.from(myRE.domNode.querySelectorAll('.mu-paragraph-content a'), node => node.getAttribute('href'));
        const content = '首段\n\n[Straße 文档]:  ./notes.md  "说明"\n\n尾段';
        expect(links()).toEqual([]);
        await pastePlainText(myRE.editor.clipboard, content);
        checkTree(myRE, original.replace('AB', `A${content}B`));
        expect(links()).toEqual(['./notes.md', './notes.md']);
        myRE.undo();
        checkTree(myRE, original);
        expect(links()).toEqual([]);
        myRE.redo();
        expect(links()).toEqual(['./notes.md', './notes.md']);
    });

    it('drops a definition inside the replaced selection and restores it on undo', async () => {
        const original = 'AB\n\n[ref]: ./old.md\n\nCD\n\n[链接][ref]\n';
        const myRE = open(original);
        const before = {
            kind: SelectionType.TEXT,
            anchor: { path: [2, 'text'], offset: 1 },
            focus: { path: [0, 'text'], offset: 1 },
        } as const;
        expect(myRE.setSelection(before)).toBe(true);
        const link = () => myRE.domNode.querySelector('.mu-paragraph-content a')?.getAttribute('href');
        expect(link()).toBe('./old.md');
        await pastePlainText(myRE.editor.clipboard, '一\n\n二\n\n三');
        checkTree(myRE, 'A一\n\n二\n\n三D\n\n[链接][ref]\n');
        expect(link()).toBeUndefined();
        myRE.undo();
        checkTree(myRE, original);
        expect(myRE.getSelectionState()).toEqual(before);
        expect(link()).toBe('./old.md');
        myRE.redo();
        expect(link()).toBeUndefined();
    });

    it.each(['[ref]: ./doc.md\n\n尾段', '首段\n\n[ref]: ./doc.md'])('handles a definition in either half of a two-paragraph paste: %s', async (input) => {
        const original = 'A\n\n[链接][ref]\n';
        const myRE = open(original);
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(0, 1, true);
        const link = () => myRE.domNode.querySelector('.mu-paragraph-content a')?.getAttribute('href');
        await pastePlainText(myRE.editor.clipboard, input);
        checkTree(myRE, original.replace('A', input));
        expect(link()).toBe('./doc.md');
        myRE.undo();
        checkTree(myRE, original);
        expect(link()).toBeUndefined();
        myRE.redo();
        expect(link()).toBe('./doc.md');
    });

    it('preserves paragraph order and the heading between two runs', async () => {
        const myRE = open('AB\n');
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const input = '一\n\n二\n\n三\n\n### 标题\n\n四\n\n五📝';
        const check = () => {
            checkTree(myRE, `A${input}B\n`);
            const position = { path: [5, 'text'], offset: '五📝'.length };
            expect(myRE.getSelectionState()).toEqual({ kind: SelectionType.TEXT, anchor: position, focus: position });
        };
        await pastePlainText(myRE.editor.clipboard, input);
        check();
        myRE.undo();
        checkTree(myRE, 'AB\n');
        myRE.redo();
        check();
    });

    it('keeps nested insertions and the list spacing rule in the same transaction', async () => {
        const original = '- AB\n- tail\n';
        const myRE = open(original);
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        const before = myRE.getSelectionState();
        const expected = '- A一\n\n  二\n\n  三📝B\n\n- tail\n';
        const check = () => {
            checkTree(myRE, expected);
            expect(myRE.domNode.querySelector('.mu-tight-list')).toBeNull();
            const position = { path: [0, 'children', 0, 'children', 2, 'text'], offset: '三📝'.length };
            expect(myRE.getSelectionState()).toEqual({ kind: SelectionType.TEXT, anchor: position, focus: position });
        };
        await pastePlainText(myRE.editor.clipboard, '一\n\n二\n\n三📝');
        check();
        myRE.undo();
        checkTree(myRE, original);
        expect(myRE.domNode.querySelector('.mu-tight-list')).not.toBeNull();
        expect(myRE.getSelectionState()).toEqual(before);
        myRE.redo();
        check();
    });

    it.each([4, 128])('rolls back all %i paragraphs if a later paragraph fails to mount', async (count) => {
        const original = 'AB\n\nkeep\n';
        const myRE = open(original);
        const page = myRE.editor.scrollPage!;
        const { jsonState, transactions } = myRE.editor;
        const before = jsonState.rawState;
        const revision = jsonState.revision;
        page.firstContentInDescendant()!.setCursor(1, 1, true);
        const selection = myRE.getSelectionState();
        const change = vi.fn();
        myRE.on('json-change', change);
        const insert = page.insertBefore.bind(page);
        const input = count === 4 ? 'a\n\nb\n\nc\n\nd' : Array.from({ length: count }, (_, i) => `第${i}段📝`).join('\n\n');
        let mounts = 0;
        vi.spyOn(page, 'insertBefore').mockImplementation((...args) => {
            if (++mounts === count / 2) {
                expect(transactions.candidateState).toHaveLength(count + 1);
                expect(jsonState.rawState).toBe(before);
                throw new Error('mount failed');
            }
            return insert(...args);
        });
        await expect(pastePlainText(myRE.editor.clipboard, input)).rejects.toThrow('mount failed');
        expect(jsonState.revision).toBe(revision);
        expect(transactions.candidateState).toBe(before);
        expect(transactions.isActive).toBe(false);
        checkTree(myRE, original);
        expect(myRE.getSelectionState()).toEqual(selection);
        expect(myRE.getHistory().stack.undo).toHaveLength(0);
        expect(change).not.toHaveBeenCalled();
    });
});
