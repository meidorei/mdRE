// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// muyajs takes the FIRST line of a paste as the code block language and
// propagates it (re-highlight / language selector), rather than concatenating
// every line into the language identifier.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    // Returns a thenable so `CodeBlock.set lang` -> loadLanguage(value).then(...)
    // does not throw under the stubbed prism.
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

function contentBlocks(myRE: MyRE): Content[] {
    const out: Content[] = [];
    let c: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (c) {
        out.push(c);
        c = c.nextContentInContext() ?? null;
    }
    return out;
}

function pasteEvent(text: string) {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: { getData: (t: string) => (t === 'text/plain' ? text : ''), files: [], items: [] },
    } as unknown as ClipboardEvent;
}

async function pasteInto(myRE: MyRE, block: Content, text: string): Promise<string> {
    const path = block.path;
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: 0, block, path },
        focus: { offset: 0, block, path },
        isCollapsed: true,
        isSelectionInSameBlock: true,
        direction: SelectionDirection.FORWARD,

    });
    await myRE.editor.clipboard.pasteHandler(pasteEvent(text), text, '');
    await new Promise(r => setTimeout(r, 40));
    return myRE.getMarkdown();
}

describe('paste — into a code block language input (muyajs parity)', () => {
    it('uses only the first line as the language and propagates it', async () => {
        const myRE = bootMyRE('```\ncode line\n```\n');
        const langInput = contentBlocks(myRE).find(b => b.blockName === 'language-input')!;

        const md = await pasteInto(myRE, langInput, 'js\nignored second line');

        expect(md).toBe('```js\ncode line\n```\n');
    });
});
