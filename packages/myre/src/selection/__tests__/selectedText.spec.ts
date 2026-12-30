import type Content from '../../block/base/content';

import type Table from '../../block/gfm/table';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';
// @vitest-environment happy-dom
import { createTextSelectionState } from '../state';

const editors: MyRE[] = [];
let originalVersion: string | undefined;

beforeEach(() => {
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (editors.length)
        editors.pop()!.destroy();
    document.getSelection()?.removeAllRanges();
    if (originalVersion === undefined)
        delete (window as Partial<Window>).MYRE_VERSION;
    else
        window.MYRE_VERSION = originalVersion;
});

function boot(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown });
    myRE.init();
    editors.push(myRE);
    return myRE;
}

function content(myRE: MyRE, text: string): Content {
    let result: Content | undefined;
    myRE.editor.scrollPage!.breadthFirstTraverse((block) => {
        if (block.isContent() && block.text === text)
            result = block;
    });
    if (!result)
        throw new Error(`Content not found: ${text}`);
    return result;
}

describe('myRE.getSelectedText', () => {
    it.each([false, true])('returns source text with UTF-16 offsets (backward: %s)', (backward) => {
        const myRE = boot('one 😀 中文 **bold**\n');
        const block = content(myRE, 'one 😀 中文 **bold**');
        const start = 4;
        const end = block.text.length;
        block.setCursor(backward ? end : start, backward ? start : end, true);

        expect(myRE.getSelectedText()).toBe('😀 中文 **bold**');
    });

    const spans = [
        { name: 'paragraphs', markdown: 'First\n\nMiddle\n\nLast\n', expected: 'rst\n\nMiddle\n\nLas' },
        { name: 'nested lists', markdown: 'First\n\n- beta\n  - gamma\n\nLast\n', expected: 'rst\n\nbeta\ngamma\n\nLas' },
        { name: 'loose lists', markdown: 'First\n\n- beta\n\n- gamma\n\nLast\n', expected: 'rst\n\nbeta\n\ngamma\n\nLas' },
        { name: 'quoted paragraphs', markdown: 'First\n\n> beta\n>\n> gamma\n\nLast\n', expected: 'rst\n\nbeta\n\ngamma\n\nLas' },
        { name: 'code and its language', markdown: 'First\n\n```js\nconst x = 1\nline two\n```\n\nLast\n', expected: 'rst\n\njs\nconst x = 1\nline two\n\nLas' },
        { name: 'table cells', markdown: 'First\n\n| a | b |\n| --- | --- |\n| c | d |\n\nLast\n', expected: 'rst\n\na\nb\nc\nd\n\nLas' },
        { name: 'rendered inline content', markdown: 'First\n\n$E = mc^2$ and <ruby>漢<rt>kan</rt></ruby>\n\nLast\n', expected: 'rst\n\n$E = mc^2$ and <ruby>漢<rt>kan</rt></ruby>\n\nLas' },
    ];

    for (const backward of [false, true]) {
        it.each(spans)(`extracts a partial range across $name (backward: ${backward})`, ({ markdown, expected }) => {
            const myRE = boot(markdown);
            const first = content(myRE, 'First');
            const last = content(myRE, 'Last');
            const start = { block: first, path: first.path, offset: 2 };
            const end = { block: last, path: last.path, offset: 3 };
            myRE.editor.selection.setSelection(
                createTextSelectionState(backward ? end : start, backward ? start : end),
            );

            expect(myRE.getSelectedText()).toBe(expected);
        });
    }

    it('returns empty text for a caret, a cleared selection and another editor', () => {
        const myRE = boot('Alpha beta\n');
        const block = content(myRE, 'Alpha beta');
        block.setCursor(2, 2);
        expect(myRE.getSelectedText()).toBe('');

        block.setCursor(0, 5);
        expect(myRE.getSelectedText()).toBe('Alpha');
        myRE.editor.selection.clear();
        expect(myRE.getSelectedText()).toBe('');

        const other = boot('Other editor\n');
        content(other, 'Other editor').setCursor(0, 5);
        expect(other.getSelectedText()).toBe('Other');
        expect(myRE.getSelectedText()).toBe('');
    });

    it('reports row-major cell text for a rectangular table selection', () => {
        const myRE = boot('| a | b |\n| --- | --- |\n| c | d |\n');
        const table = content(myRE, 'a').closestBlock('table') as Table;

        myRE.editor.selection.table.selectTable(table);

        expect(myRE.editor.selection.type).toBe('table');
        expect(document.getSelection()!.rangeCount).toBe(0);
        expect(myRE.getSelectedText()).toBe('a\tb\nc\td');
    });

    it('uses an explicit text selection made after a frozen table selection', () => {
        const myRE = boot('| a | b |\n| --- | --- |\n| c | d |\n\nNext paragraph\n');
        const table = content(myRE, 'a').closestBlock('table') as Table;
        myRE.editor.selection.table.selectTable(table);

        content(myRE, 'Next paragraph').setCursor(0, 4);

        expect(myRE.getSelectedText()).toBe('Next');
    });
});
