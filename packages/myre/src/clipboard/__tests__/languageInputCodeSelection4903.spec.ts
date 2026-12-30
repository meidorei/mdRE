// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import type { MyRE } from '../../myre';
import type { TState } from '../../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// #4903 / #5148: a selection running from a code fence's language line into
// that same block's code (e.g. Shift+ArrowDown in the language input) is cut
// by paste, typing or Backspace. The cut must leave the json state describing
// the same document as the block tree; otherwise later edits build ops for
// blocks the json state no longer has and its flush throws.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => Promise.resolve([]),
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyREClass(host, { markdown } as ConstructorParameters<typeof MyREClass>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function findContent(myRE: MyRE, blockName: string): Content {
    let block: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (block && block.blockName !== blockName)
        block = block.nextContentInContext() ?? null;
    if (!block)
        throw new Error(`no ${blockName} in the document`);
    return block;
}

function treeState(myRE: MyRE): TState[] {
    const states: TState[] = [];
    myRE.editor.scrollPage!.forEach(block => states.push((block as Parent).getState()));
    return states;
}

// Report a forward selection from `anchor` to `focus` until the cut collapses
// it; the paste that follows the cut must then read the caret the cut placed.
function selectUntilCut(myRE: MyRE, anchor: Content, anchorOffset: number, focus: Content, focusOffset: number) {
    const { selection, clipboard } = myRE.editor;
    const anchorPath = anchor.path;
    const focusPath = focus.path;
    selection.getTextSelection = () => ({
        anchor: { offset: anchorOffset, block: anchor, path: anchorPath },
        focus: { offset: focusOffset, block: focus, path: focusPath },
        isCollapsed: false,
        isSelectionInSameBlock: false,
        direction: SelectionDirection.FORWARD,

    });
    const cut = clipboard.cutHandler.bind(clipboard);
    clipboard.cutHandler = () => {
        cut();
        delete (selection as Partial<typeof selection>).getTextSelection;
    };
}

function pasteEvent(text: string) {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: { getData: (t: string) => (t === 'text/plain' ? text : ''), files: [], items: [] },
    } as unknown as ClipboardEvent;
}

describe('selection from a language line into its own code (#4903, #5148)', () => {
    it('cutting it keeps the blocks after the code block in the json state', () => {
        const myRE = bootMyRE('```js\nconst x = 1\n```\n\nhello world\n');
        selectUntilCut(myRE, findContent(myRE, 'language-input'), 1, findContent(myRE, 'codeblock.content'), 3);

        myRE.editor.clipboard.cutHandler();
        myRE.editor.transactions.flush();

        expect(myRE.getMarkdown()).toBe('jst x = 1\n\nhello world\n');
        expect(myRE.editor.jsonState.getState()).toEqual(treeState(myRE));
    });

    it('cutting it when the code block is the last block does not break the json flush', () => {
        const myRE = bootMyRE('intro\n\n```js\nconst x = 1\n```\n');
        selectUntilCut(myRE, findContent(myRE, 'language-input'), 1, findContent(myRE, 'codeblock.content'), 3);

        myRE.editor.clipboard.cutHandler();

        expect(() => myRE.editor.transactions.flush()).not.toThrow();
        expect(myRE.getMarkdown()).toBe('intro\n\njst x = 1\n');
        expect(myRE.editor.jsonState.getState()).toEqual(treeState(myRE));
    });

    it('pasting over it replaces the selection and keeps the json state in sync', async () => {
        const myRE = bootMyRE('```js\nconst x = 1\n```\n\nhello world\n');
        selectUntilCut(myRE, findContent(myRE, 'language-input'), 1, findContent(myRE, 'codeblock.content'), 3);

        await myRE.editor.clipboard.pasteHandler(pasteEvent('python'), 'python', '');
        myRE.editor.transactions.flush();

        expect(myRE.getMarkdown()).toBe('jpythonst x = 1\n\nhello world\n');
        expect(myRE.editor.jsonState.getState()).toEqual(treeState(myRE));
    });
});
