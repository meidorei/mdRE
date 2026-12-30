// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';

// Restored history can omit the undo caret, leaving the selection cached on
// a removed paragraph. Select All must resolve against the live tree (#5387).

const bootedMyREs: MyRE[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
    delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}

function undoNewParagraphAfter(myRE: MyRE, text: string): void {
    const leaf = myRE.editor.scrollPage!.firstContentInDescendant() as Content;
    expect(leaf.text).toBe(text);
    leaf.setCursor(text.length, text.length, true);
    myRE.insertParagraph('after', 'b');
    myRE.editor.transactions.flush();
    const history = myRE.getHistory();
    history.stack.undo[0].selection = null;
    myRE.setHistory(history);
    // @ts-expect-error reach into the private stack to pin the precondition.
    expect(myRE.editor.history._stack.undo.map(entry => entry.selection)).toEqual([null]);
    myRE.undo();
    expect(myRE.getSelection()).toBeNull();
}

describe('selectAll after undo removed the caret paragraph (#5387)', () => {
    for (const markdown of ['a\n', 'a\n\nc\n']) {
        it(`selects the whole document of ${JSON.stringify(markdown)}`, () => {
            const myRE = bootMyRE(markdown);
            undoNewParagraphAfter(myRE, 'a');
            const { selection } = myRE.editor;
            const scrollPage = myRE.editor.scrollPage!;

            selection.selectAll();

            const last = scrollPage.lastContentInDescendant()!;
            expect(selection.anchorBlock).toBe(scrollPage.firstContentInDescendant());
            expect(selection.focusBlock).toBe(last);
            expect(selection.anchor!.offset).toBe(0);
            expect(selection.focus!.offset).toBe(last.text.length);
        });
    }
});
