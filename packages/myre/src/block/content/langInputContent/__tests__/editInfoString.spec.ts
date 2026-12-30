// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { MyRE } from '../../../../myre';

function boot(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    return myRE;
}

interface ILangInput {
    domNode: HTMLElement;
    inputHandler: () => void;
}

function firstLangInput(myRE: MyRE): ILangInput {
    const codeBlock = myRE.editor.scrollPage!.firstChild as unknown as {
        firstContentInDescendant: () => ILangInput;
    };
    return codeBlock.firstContentInDescendant();
}

describe('language input edits the whole info string (#4770 follow-up)', () => {
    it('keeps a typed multi-word info string instead of truncating it', () => {
        const myRE = boot('```js\nx\n```\n');
        const li = firstLangInput(myRE);
        // Emulate typing the full info string into the language input, with the
        // caret inside it (inputHandler reads the live selection).
        li.domNode.textContent = 'js title="app.js"';
        const range = document.createRange();
        range.selectNodeContents(li.domNode);
        range.collapse(false);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);

        li.inputHandler();
        myRE.editor.transactions.flush();
        expect(myRE.getMarkdown().split('\n')[0]).toBe('```js title="app.js"');
    });
});
