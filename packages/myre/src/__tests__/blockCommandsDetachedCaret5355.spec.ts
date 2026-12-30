// @vitest-environment happy-dom

import type Content from '../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../myre';

// Legacy history can omit the undo caret; setContent without autoFocus also
// leaves cached blocks detached. Commands must reject either stale target
// without mutating the current document (#5355).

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

function placeCaretAtEnd(myRE: MyRE, text: string): Content {
    let leaf = myRE.editor.scrollPage!.firstContentInDescendant();
    while (leaf && leaf.text !== text)
        leaf = leaf.nextContentInContext() ?? null;
    if (!leaf)
        throw new Error(`no content block with text "${text}"`);
    leaf.setCursor(text.length, text.length, true);
    return leaf;
}

function undoEntrySelections(myRE: MyRE): unknown[] {
    // @ts-expect-error reach into the private stack to pin the precondition.
    return myRE.editor.history._stack.undo.map(entry => entry.selection);
}

const DETACHING_SETUPS: [string, () => { myRE: MyRE; markdown: string }][] = [
    ['undo removed the caret paragraph', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        placeCaretAtEnd(myRE, 'Hello');
        myRE.insertParagraph('after', 'abc');
        myRE.editor.transactions.flush();
        const history = myRE.getHistory();
        history.stack.undo[0].selection = null;
        myRE.setHistory(history);
        expect(undoEntrySelections(myRE)).toEqual([null]);
        myRE.undo();
        return { myRE, markdown: 'Hello\n\nWorld\n' };
    }],
    ['setContent without autoFocus replaced the document', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        placeCaretAtEnd(myRE, 'World');
        myRE.setContent('Other\n\nDoc\n');
        return { myRE, markdown: 'Other\n\nDoc\n' };
    }],
];

const COMMANDS: [string, (myRE: MyRE) => void][] = [
    ['insertParagraph before', myRE => myRE.insertParagraph('before')],
    ['insertParagraph after', myRE => myRE.insertParagraph('after')],
    ['createTable', myRE => myRE.createTable({ rows: 2, columns: 2 })],
];

describe('block commands while the caret caches point at a detached block (#5355)', () => {
    for (const [setupName, setup] of DETACHING_SETUPS) {
        for (const [commandName, run] of COMMANDS) {
            it(`${commandName} is a no-op after ${setupName}`, () => {
                const { myRE, markdown } = setup();
                expect(myRE.editor.activeContentBlock).toBeNull();

                expect(() => run(myRE)).not.toThrow();
                myRE.editor.transactions.flush();
                expect(myRE.getMarkdown()).toBe(markdown);
            });
        }
    }
});
