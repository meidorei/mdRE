// @vitest-environment happy-dom

import type { IJSONChangePayload } from '../../state/changePayload';
import type { IBulletListState, TState } from '../../state/types';
import * as json1 from 'ot-json1';
import { afterEach, describe, expect, it, vi } from 'vitest';
import History from '../../history';
import { ImageResources } from '../../inline/resources/images';
import { MyRE } from '../../myre';
import { SelectionType } from '../../selection/types';
import JSONState, { asDoc } from '../../state';
import { MarkdownToState } from '../../state/markdownToState';
import { ChangeSource } from '../../types';

const instances: MyRE[] = [];

afterEach(() => {
    for (const myRE of instances.splice(0)) {
        myRE.destroy();
        myRE.domNode.remove();
    }
    vi.restoreAllMocks();
    document.getSelection()?.removeAllRanges();
});

function boot(markdown = '- a\n- c\n') {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, preferLooseListItem: false });
    instances.push(myRE);
    myRE.init();
    myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
    return myRE;
}

function paragraph(text = 'b') {
    return json1.insertOp([0, 'children', 0, 'children', 1], asDoc({ name: 'paragraph', text }));
}

function liveState(myRE: MyRE) {
    return myRE.editor.scrollPage!.children.map((block) => {
        if (!block.isParent())
            throw new Error('Expected a document block');
        return block.getState();
    });
}

function expectConsistent(myRE: MyRE, loose: boolean) {
    expect(liveState(myRE)).toEqual(myRE.getState());
    expect((myRE.getState()[0] as IBulletListState).meta.loose).toBe(loose);
    expect(myRE.domNode.querySelector('ul')!.classList.contains('mu-tight-list')).toBe(!loose);
}

describe('completed edit transactions', () => {
    it('restores inline syntax and a backward range on text replay, discarding modified markup', () => {
        const lines = Array.from({ length: 32 }, (_, i) => `段落 ${i}`);
        const myRE = boot(`${lines.join('\n\n')}\n`);
        const before = {
            kind: SelectionType.TEXT,
            anchor: { path: [31, 'text'], offset: 2 },
            focus: { path: [0, 'text'], offset: 1 },
        } as const;
        expect(myRE.setSelection(before)).toBe(true);
        const writer = json1.type.writeCursor();
        for (let i = 0; i < lines.length; i++)
            writer.writeAtPath([i, 'text'], 'es', [2, i % 2 ? '**粗体**' : '📝']);
        myRE.editor.updateContents(writer.get(), before, ChangeSource.User);
        const elements = myRE.domNode.querySelectorAll('.mu-paragraph-content');
        expect(elements[1].querySelector('strong')).not.toBeNull();
        elements[2].firstElementChild!.setAttribute('style', 'color:red');
        myRE.undo();
        expect(myRE.getSelectionState()).toEqual(before);
        expect(myRE.domNode.querySelector('strong')).toBeNull();
        expect(elements[2].firstElementChild!.hasAttribute('style')).toBe(false);
        expect([...elements].map(node => node.textContent)).toEqual(lines);
        myRE.redo();
        expect(myRE.getSelectionState()).toEqual(before);
        expect(myRE.domNode.querySelectorAll('strong')).toHaveLength(16);
        expect(liveState(myRE)).toEqual(myRE.getState());
    });

    it('replays a replace-all from the committed paragraphs without replacing plain text nodes', () => {
        const lines = ['光标📝', ...Array.from({ length: 32 }, (_, i) => `旧词 ${i} 👩‍💻 旧词`)];
        const markdown = `${lines.join('\n\n')}\n`;
        const myRE = boot(markdown);
        const before = myRE.getSelectionState();
        myRE.setSearchVisible(true);
        myRE.search('旧词', { selectHighlight: false });
        myRE.replace('新📝', { isSingle: false, isRegexp: false, fromSelection: true });
        myRE.flush();
        myRE.search('', { selectHighlight: false });
        const elements = [...myRE.domNode.querySelectorAll('.mu-paragraph-content')];
        const nodes = elements.map(node => node.querySelector('.mu-plain-text')!.firstChild);
        const verify = (expected: string) => {
            expect(myRE.getMarkdown()).toBe(expected);
            expect(myRE.getSelectionState()).toEqual(before);
            expect(liveState(myRE)).toEqual(myRE.getState());
            expect(elements.map(node => node.textContent)).toEqual(expected.trimEnd().split('\n\n'));
            elements.forEach((node, i) => expect(node.firstChild!.firstChild).toBe(nodes[i]));
        };
        myRE.undo();
        verify(markdown);
        myRE.redo();
        verify(markdown.replaceAll('旧词', '新📝'));
    });

    it('appends only independent ordered text edits and composes intervening operations', () => {
        const { transactions, jsonState } = boot('甲\n\n乙\n\n丙\n\n丁\n').editor;
        const original = jsonState.rawState;
        const compose = vi.spyOn(json1.type, 'compose');
        transactions.editOperation([0, 'text'], [1, '1']);
        const first = transactions.candidateState;
        const diff = [1, '2'];
        transactions.editOperation([2, 'text'], diff);
        diff[1] = 'mutated';
        expect(compose).toHaveBeenCalledOnce();
        expect(first[2]).toEqual({ name: 'paragraph', text: '丙' });
        expect(transactions.candidateState[2]).toEqual({ name: 'paragraph', text: '丙2' });
        transactions.editOperation([2, 'text'], [2, '3']);
        transactions.editOperation([1, 'text'], [1, '4']);
        transactions.insertValueOperation([1], asDoc({ name: 'paragraph', text: '新' }));
        transactions.editOperation([3, 'text'], [3, '5']);
        expect(transactions.candidateState).toEqual(
            ['甲1', '新', '乙4', '丙235', '丁'].map(text => ({ name: 'paragraph', text })),
        );
        transactions.cancel();
        expect(transactions.candidateState).toBe(original);
        transactions.moveOperation([3], [0]);
        transactions.editOperation([2, 'text'], [1, '6']);
        expect(transactions.candidateState[2]).toEqual({ name: 'paragraph', text: '乙6' });
        transactions.cancel();
    });

    it('projects a move at its destination without rebuilding unrelated blocks', () => {
        const myRE = boot('一\n\n二\n\n三\n');
        const page = myRE.editor.scrollPage!;
        const untouched = page.find(1);
        myRE.editor.updateContents(json1.moveOp([2], [0]), null, ChangeSource.User);
        expect(myRE.getMarkdown()).toBe('三\n\n一\n\n二\n');
        expect(liveState(myRE)).toEqual(myRE.getState());
        expect(page.find(2)).toBe(untouched);
        myRE.undo();
        expect(liveState(myRE)).toEqual(myRE.getState());
        expect(page.find(1)).toBe(untouched);
    });

    it.each([false, true])('keeps a moved subtree and its nested edits in sync on replay (scoped: %s)', (scoped) => {
        const myRE = boot('> 甲📝\n>\n> 乙\n\n尾\n');
        const before = myRE.getState();
        const selection = myRE.getSelectionState();
        const seam = { path: [1, 'children', 0, 'text'], offset: 2 };
        const next = { kind: SelectionType.TEXT, anchor: seam, focus: seam } as const;
        const op = json1.type.compose(
            json1.moveOp([0], [1]),
            json1.editOp([1, 'children', 0, 'text'], 'text-unicode', [1, '新']),
        );
        const changes = vi.fn();
        myRE.on('json-change', changes);
        const move = () => myRE.editor.updateContents(op, next, ChangeSource.User);
        if (scoped)
            myRE.transact(move);
        else
            move();
        const after = myRE.getState();
        expect(after).toEqual(json1.type.apply(asDoc(before), op));
        expect(liveState(myRE)).toEqual(after);
        expect(myRE.getSelectionState()).toEqual(next);
        expect(myRE.getHistory().stack.undo).toHaveLength(1);
        myRE.undo();
        expect(liveState(myRE)).toEqual(before);
        expect(myRE.getState()).toEqual(before);
        expect(myRE.getSelectionState()).toEqual(selection);
        myRE.redo();
        expect(liveState(myRE)).toEqual(after);
        expect(myRE.getState()).toEqual(after);
        expect(myRE.getSelectionState()).toEqual(next);
        expect(changes).toHaveBeenCalledTimes(3);
    });

    it.each([
        {
            label: 'cross-quote move',
            markdown: '> 甲\n>\n> 乙📝\n\n中\n\n> 丙\n',
            op: json1.moveOp([0, 'children', 1], [2, 'children', 0]),
        },
        {
            label: 'row with hidden cells',
            markdown: '| 名 | 字 |\n| --- | --- |\n| a | b | 保留 |\n| c | d |\n',
            op: json1.moveOp([0, 'children', 1], [0, 'children', 2]),
        },
        {
            label: 'heading with a changed underline',
            markdown: '标题\n===\n\n尾\n',
            op: json1.type.compose(json1.moveOp([0], [1]), json1.replaceOp([1, 'syntax', 'underline'], '===', '=====')),
        },
    ])('replays a $label without rebuilding neighbouring blocks', ({ markdown, op }) => {
        const myRE = boot(markdown);
        const page = myRE.editor.scrollPage!;
        const rebuild = vi.spyOn(page, 'updateState');
        const before = myRE.getState();
        const after = json1.type.apply(asDoc(before), op);
        myRE.editor.updateContents(op, null, ChangeSource.User);
        expect(liveState(myRE)).toEqual(after);
        expect(myRE.getState()).toEqual(after);
        myRE.undo();
        expect(liveState(myRE)).toEqual(before);
        expect(myRE.getState()).toEqual(before);
        myRE.redo();
        expect(liveState(myRE)).toEqual(after);
        expect(rebuild).not.toHaveBeenCalled();
    });

    it('recomputes the winning reference definition after moving a block', () => {
        const myRE = boot('[r]: ./one.md\n\n[r]: ./two.md\n\n[文档][r]\n');
        const href = () => myRE.domNode.querySelector('.mu-reference-link')?.getAttribute('href');
        expect(href()).toBe('./one.md');
        myRE.editor.updateContents(json1.moveOp([0], [1]), null, ChangeSource.User);
        expect(href()).toBe('./two.md');
        myRE.undo();
        expect(href()).toBe('./one.md');
        myRE.redo();
        expect(href()).toBe('./two.md');
    });

    it.each([false, true])('renders inserted reference links against their document (scoped: %s)', (scoped) => {
        const myRE = boot('seed\n');
        const operation = json1.type.compose(
            json1.insertOp([1], asDoc({ name: 'paragraph', text: '[ref]: https://example.com' })),
            json1.insertOp([2], asDoc({ name: 'paragraph', text: '[label][ref]' })),
        );
        const apply = () => myRE.editor.updateContents(operation, null, ChangeSource.Api);
        if (scoped)
            myRE.transact(apply);
        else
            apply();
        expect(liveState(myRE)).toEqual(myRE.getState());
        expect(myRE.domNode.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
    });

    it('does not repaint the outgoing image against the next document directory', () => {
        const request = vi.spyOn(ImageResources.prototype, 'request').mockResolvedValue(null);
        const myRE = boot('![old](outgoing.png)\n');
        expect(request).toHaveBeenCalledWith(expect.stringContaining('outgoing.png'), false);
        request.mockClear();

        myRE.setContent('![new](incoming.png)\n');

        expect(request).not.toHaveBeenCalledWith(expect.stringContaining('outgoing.png'), expect.anything());
        expect(request).toHaveBeenCalledWith(expect.stringContaining('incoming.png'), false);
        expect(myRE.editor.activeContentBlock).toBeNull();
        expect(myRE.getSelectionState()).toBeNull();
        expect(myRE.getMarkdown()).toBe('![new](incoming.png)\n');
    });

    it('still repaints inline syntax when the caret leaves a block in the same document', () => {
        const myRE = boot('**bold**\n\nnext\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const last = myRE.editor.scrollPage!.lastContentInDescendant()!;
        const update = vi.spyOn(first, 'update');

        last.setCursor(1, 1, true);
        expect(update).toHaveBeenCalled();
        expect(myRE.editor.activeContentBlock).toBe(last);
    });

    it('rejects setContent inside a scope before changing the document or history', () => {
        const myRE = boot();
        myRE.insertParagraph('after', 'b');
        const before = myRE.getState();
        const history = myRE.getHistory();
        const change = vi.fn();
        myRE.on('json-change', change);
        expect(() => myRE.transact(() => myRE.setContent('replacement\n'))).toThrow('cannot run inside an edit transaction');
        expect(myRE.getState()).toEqual(before);
        expect(liveState(myRE)).toEqual(before);
        expect(myRE.getHistory()).toEqual(history);
        expect(change).not.toHaveBeenCalled();
    });

    it('preserves API source and user-only history policy inside a scope', () => {
        const myRE = boot('seed\n');
        const userHistory = new History(myRE, { userOnly: true, maxStack: 100, delay: 1000 });
        const changes: IJSONChangePayload[] = [];
        myRE.on('json-change', (change: IJSONChangePayload) => changes.push(change));
        myRE.transact(() => {
            myRE.editor.updateContents(json1.insertOp([1], asDoc({ name: 'paragraph', text: 'api' })), null, ChangeSource.Api);
        });
        expect(changes.map(change => change.source)).toEqual([ChangeSource.Api]);
        expect(userHistory.getHistory().stack.undo).toHaveLength(0);
    });

    it.each([false, true])('treats mixed API and Block edits as a user command (API first: %s)', (apiFirst) => {
        const myRE = boot('seed\n');
        const before = myRE.getState();
        const changes: IJSONChangePayload[] = [];
        myRE.on('json-change', (change: IJSONChangePayload) => changes.push(change));
        const api = () => myRE.editor.updateContents(json1.insertOp([1], asDoc({ name: 'paragraph', text: 'api' })), null, ChangeSource.Api);
        const user = () => {
            myRE.editor.scrollPage!.firstContentInDescendant()!.text = 'user';
        };
        myRE.transact(() => {
            (apiFirst ? api : user)();
            myRE.transact(apiFirst ? user : api);
        });
        expect(changes.map(change => change.source)).toEqual([ChangeSource.User]);
        expect(liveState(myRE)).toEqual(myRE.getState());
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
    });

    it('refreshes reference definitions between provisional edits and after rollback', () => {
        const myRE = boot('[ref]: https://first.example\n\n[label][ref]\n');
        const replace = (before: string, after: string) => {
            myRE.editor.updateContents(json1.editOp([0, 'text'], 'text-unicode', [{ d: `[ref]: ${before}` }, `[ref]: ${after}`]), null, ChangeSource.Api);
        };
        expect(() => myRE.transact(() => {
            replace('https://first.example', 'https://second.example');
            expect(myRE.domNode.querySelector('a')?.getAttribute('href')).toBe('https://second.example');
            replace('https://second.example', 'https://third.example');
            expect(myRE.domNode.querySelector('a')?.getAttribute('href')).toBe('https://third.example');
            throw new Error('abort');
        })).toThrow('abort');
        expect(myRE.domNode.querySelector('a')?.getAttribute('href')).toBe('https://first.example');
        expect(liveState(myRE)).toEqual(myRE.getState());
        expect(myRE.getHistory().stack.undo).toHaveLength(0);
    });

    it('rejects reparsing options inside a scope before changing options or state', () => {
        const myRE = boot();
        const before = myRE.getState();
        const frontMatter = myRE.options.frontMatter;
        expect(() => myRE.transact(() => myRE.setOptions({ frontMatter: !frontMatter }, true))).toThrow('cannot run inside an edit transaction');
        expect(myRE.options.frontMatter).toBe(frontMatter);
        expect(myRE.getState()).toEqual(before);
        expect(liveState(myRE)).toEqual(before);
    });

    it.each(['options', 'locale'])('flushes pending edits before a %s rebuild and keeps subsequent edits consistent', (refresh) => {
        const myRE = boot('seed\n');
        const content = myRE.editor.scrollPage!.firstContentInDescendant()!;
        content.text = 'changed';
        content.update();
        if (refresh === 'options')
            myRE.setOptions({ codeBlockLineNumbers: true }, true);
        else
            myRE.locale({ name: 'review-test', resource: {} });
        myRE.flush();
        expect(myRE.getMarkdown()).toBe('changed\n');
        expect(liveState(myRE)).toEqual(myRE.getState());
        expect(myRE.domNode.querySelector('.mu-paragraph-content')!.textContent).toBe('changed');
        expect(myRE.getHistory().stack.undo).toHaveLength(1);

        myRE.editor.history.cutoff();
        const rebuilt = myRE.editor.scrollPage!.firstContentInDescendant()!;
        rebuilt.text += '!';
        rebuilt.update();
        myRE.flush();
        expect(myRE.getMarkdown()).toBe('changed!\n');
        expect(liveState(myRE)).toEqual(myRE.getState());
        expect(myRE.domNode.querySelector('.mu-paragraph-content')!.textContent).toBe('changed!');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('changed\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('seed\n');
    });

    it.each(['options', 'locale'])('rejects a scoped %s rebuild before changing configuration', (refresh) => {
        const myRE = boot('seed\n');
        const before = myRE.getState();
        const options = { ...myRE.options };
        const language = myRE.i18n.lang;
        const change = vi.fn();
        myRE.on('json-change', change);
        expect(() => myRE.transact(() => {
            const content = myRE.editor.scrollPage!.firstContentInDescendant()!;
            content.text = 'changed';
            content.update();
            if (refresh === 'options')
                myRE.setOptions({ codeBlockLineNumbers: !options.codeBlockLineNumbers }, true);
            else
                myRE.locale({ name: 'review-test', resource: {} });
        })).toThrow('cannot run inside an edit transaction');
        expect(myRE.options).toEqual(options);
        expect(myRE.i18n.lang).toBe(language);
        expect(myRE.getState()).toEqual(before);
        expect(liveState(myRE)).toEqual(before);
        expect(myRE.domNode.querySelector('.mu-paragraph-content')!.textContent).toBe('seed');
        expect(myRE.getHistory().stack.undo).toHaveLength(0);
        expect(change).not.toHaveBeenCalled();
    });

    it('rolls back a locked document without enabling user edits or publishing a change', () => {
        const myRE = boot('seed\n');
        const before = myRE.getState();
        const revision = myRE.editor.jsonState.revision;
        const change = vi.fn();
        myRE.on('json-change', change);
        expect(() => myRE.transact(() => {
            const content = myRE.editor.scrollPage!.firstContentInDescendant()!;
            content.text = 'changed';
            content.update();
            myRE.setReadOnly(true);
            throw new Error('abort locked command');
        })).toThrow('abort locked command');
        expect(myRE.getState()).toEqual(before);
        expect(liveState(myRE)).toEqual(before);
        expect(myRE.domNode.querySelector('.mu-paragraph-content')!.textContent).toBe('seed');
        expect(myRE.isReadOnly).toBe(true);
        expect(myRE.canMutate).toBe(false);
        expect(myRE.editor.jsonState.revision).toBe(revision);
        expect(myRE.getHistory().stack.undo).toHaveLength(0);
        expect(change).not.toHaveBeenCalled();
        myRE.editor.scrollPage!.firstContentInDescendant()!.text = 'blocked';
        myRE.flush();
        expect(liveState(myRE)).toEqual(before);
    });

    it('commits nested Block commands and API operations once, with a complete history operation', () => {
        const myRE = boot();
        const before = myRE.getState();
        const apply = vi.spyOn(myRE.editor.jsonState, 'apply');
        const changes: IJSONChangePayload[] = [];
        const listener = (payload: IJSONChangePayload) => {
            expectConsistent(myRE, true);
            changes.push(payload);
        };
        myRE.on('json-change', listener);
        myRE.transact(() => {
            myRE.insertParagraph('after', 'b');
            myRE.transact(() => {
                myRE.editor.updateContents(
                    json1.insertOp([0, 'children', 1, 'children', 1], asDoc({ name: 'paragraph', text: 'd' })),
                    null,
                    ChangeSource.User,
                );
            });
            expect(apply).not.toHaveBeenCalled();
            expect(changes).toHaveLength(0);
        });
        expect(apply).toHaveBeenCalledOnce();
        expect(apply.mock.calls[0][0]).toEqual(changes[0].op);
        expect(json1.type.apply(asDoc(before), changes[0].op)).toEqual(myRE.getState());
        expect(myRE.getHistory().stack.undo).toHaveLength(1);
        myRE.off('json-change', listener);
        const after = myRE.getState();
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        myRE.redo();
        expect(myRE.getState()).toEqual(after);
    });

    it('checks editing rules against the live preview and commits the corrected operation', () => {
        const myRE = boot();
        const { jsonState, transactions } = myRE.editor;
        const preview = vi.spyOn(jsonState, 'preview');
        const inserted = { name: 'paragraph' as const, text: 'b' };
        myRE.transact(() => {
            const op = json1.insertOp([0, 'children', 0, 'children', 1], asDoc(inserted));
            myRE.editor.updateContents(op, null, ChangeSource.User);
            inserted.text = 'changed externally';
            const list = transactions.candidateState[0] as IBulletListState;
            expect(list.meta.loose).toBe(false);
            expect(list.children[0].children[1]).toEqual({ name: 'paragraph', text: 'b' });
            expect(preview).toHaveBeenCalledOnce();
        });
        expect(preview).toHaveBeenCalledTimes(2);
        expectConsistent(myRE, true);
        expect(myRE.getMarkdown()).not.toContain('changed externally');
    });

    it('does not normalize a temporary structure within a mixed API and Block transaction', () => {
        const myRE = boot();
        const before = myRE.getState();
        const revision = myRE.editor.jsonState.revision;
        const change = vi.fn();
        myRE.on('json-change', change);
        myRE.transact(() => {
            myRE.editor.updateContents(paragraph(), null, ChangeSource.User);
            const block = myRE.editor.scrollPage!.queryBlock([0, 'children', 0, 'children', 1]);
            block!.remove();
        });
        expectConsistent(myRE, false);
        expect(myRE.getState()).toEqual(before);
        expect(myRE.editor.jsonState.revision).toBe(revision);
        expect(change).not.toHaveBeenCalled();
    });

    it('does not let an explicit flush split an active transaction', () => {
        const myRE = boot();
        const change = vi.fn();
        myRE.on('json-change', change);
        myRE.transact(() => {
            myRE.insertParagraph('after', 'b');
            myRE.flush();
            expect(change).not.toHaveBeenCalled();
            myRE.insertParagraph('after', 'd');
        });
        expect(change).toHaveBeenCalledOnce();
        expectConsistent(myRE, true);
    });

    it('rejects nested history navigation before changing either history stack', () => {
        const myRE = boot();
        myRE.insertParagraph('after', 'b');
        const before = myRE.getState();
        const history = myRE.getHistory();
        expect(() => myRE.transact(() => myRE.undo())).toThrow('cannot run inside an edit transaction');
        expect(myRE.getState()).toEqual(before);
        expect(myRE.getHistory()).toEqual(history);
        expectConsistent(myRE, true);
    });

    it('rolls back a failed command without a partial document, event, or history entry', () => {
        const myRE = boot();
        const before = myRE.getState();
        const revision = myRE.editor.jsonState.revision;
        const change = vi.fn();
        myRE.on('json-change', change);
        expect(() => myRE.transact(() => {
            myRE.insertParagraph('after', 'b');
            throw new Error('abort command');
        })).toThrow('abort command');
        expect(myRE.getState()).toEqual(before);
        expectConsistent(myRE, false);
        expect(myRE.editor.jsonState.revision).toBe(revision);
        expect(myRE.getHistory().stack.undo).toHaveLength(0);
        expect(change).not.toHaveBeenCalled();
        myRE.editor.updateContents(paragraph(), null, ChangeSource.User);
        expectConsistent(myRE, true);
    });

    it('aborts the outer scope even when a nested command exception is caught', () => {
        const myRE = boot();
        const before = myRE.getState();
        expect(() => myRE.transact(() => {
            try {
                myRE.transact(() => {
                    myRE.insertParagraph('after', 'b');
                    throw new Error('nested failure');
                });
            }
            catch {}
        })).toThrow('nested failure');
        expect(myRE.getState()).toEqual(before);
        expectConsistent(myRE, false);
    });

    it('flushes an earlier live edit before an independent API transaction', () => {
        const myRE = boot();
        const observed: TState[][] = [];
        myRE.on('json-change', (payload: IJSONChangePayload) => {
            expect(liveState(myRE)).toEqual(payload.doc);
            observed.push(payload.doc);
        });
        myRE.editor.scrollPage!.firstContentInDescendant()!.text = 'changed';
        myRE.editor.updateContents(paragraph(), null, ChangeSource.Api);
        expect(observed).toHaveLength(2);
        expect((observed[0][0] as IBulletListState).children[0].children).toEqual([{ name: 'paragraph', text: 'changed' }]);
        expectConsistent(myRE, true);
    });

    it('lets event listeners start a new transaction after both representations are committed', () => {
        const myRE = boot();
        const observed: IJSONChangePayload[] = [];
        myRE.on('json-change', (payload: IJSONChangePayload) => {
            expect(liveState(myRE)).toEqual(payload.doc);
            observed.push(payload);
            if (observed.length === 1)
                myRE.editor.updateContents(json1.insertOp([1], asDoc({ name: 'paragraph', text: 'next' })), null, ChangeSource.Api);
        });
        myRE.insertParagraph('after', 'b');
        expect(observed).toHaveLength(2);
        expect(observed[1].prevDoc).toEqual(observed[0].doc);
        expect(liveState(myRE)).toEqual(myRE.getState());
    });

    it('replays undo and redo without running editing rules again', () => {
        const myRE = boot();
        const parse = vi.spyOn(MarkdownToState.prototype, 'generate');
        myRE.editor.updateContents(json1.insertOp([0, 'children', 0, 'children', 1], asDoc({
            name: 'code-block',
            meta: { type: 'fenced', lang: '' },
            text: 'x',
        })), null, ChangeSource.User);
        expect(parse).toHaveBeenCalled();
        const after = myRE.getState();
        parse.mockClear();
        myRE.setOptions({ preferLooseListItem: true });
        myRE.undo();
        myRE.redo();
        expect(parse).not.toHaveBeenCalled();
        expect(myRE.getState()).toEqual(after);
        expectConsistent(myRE, false);
    });

    it('records the completed operation for a whole-document replacement', () => {
        const myRE = boot();
        const before = myRE.getState();
        const target = myRE.getState();
        (target[0] as IBulletListState).children[0].children.push({ name: 'paragraph', text: 'b' });
        expect(myRE.replaceContent(target)).toBe(true);
        const after = myRE.getState();
        expectConsistent(myRE, true);
        expect(myRE.getHistory().stack.undo).toHaveLength(1);
        myRE.undo();
        expect(myRE.getState()).toEqual(before);
        myRE.redo();
        expect(myRE.getState()).toEqual(after);
        expectConsistent(myRE, true);
    });

    it('can replay a completed operation while still recording its history policy', () => {
        const myRE = boot();
        const parse = vi.spyOn(MarkdownToState.prototype, 'generate');
        myRE.editor.transactions.apply(json1.insertOp([0, 'children', 0, 'children', 1], asDoc({
            name: 'code-block',
            meta: { type: 'fenced', lang: '' },
            text: 'x',
        })), { replay: true, source: ChangeSource.Api });
        expect(parse).not.toHaveBeenCalled();
        expect(myRE.getHistory().stack.undo).toHaveLength(1);
        expectConsistent(myRE, false);
    });

    it('keeps JSONState.apply literal and independent of editor rules and notifications', () => {
        const myRE = boot();
        const state = new JSONState(myRE, myRE.getState());
        const input = paragraph();
        const original = structuredClone(input);
        const change = vi.fn();
        myRE.on('json-change', change);
        state.apply(input);
        const list = state.getState()[0] as IBulletListState;
        expect(list.children[0].children).toHaveLength(2);
        expect(list.meta.loose).toBe(false);
        expect(input).toEqual(original);
        expect(change).not.toHaveBeenCalled();
    });
});
