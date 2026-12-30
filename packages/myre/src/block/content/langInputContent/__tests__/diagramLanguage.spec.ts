// @vitest-environment happy-dom

import type Content from '../../../base/content';
import type Parent from '../../../base/parent';
import type LangInputContent from '../index';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../../../myre';

// #5060: leaving a code block's language input commits the language. A diagram
// language turns the block into a diagram block — what loading its ```lang
// fence produces — instead of leaving a code block with no preview.

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function block(myRE: MyRE, index: number): Parent {
    return myRE.editor.scrollPage!.find(index) as Parent;
}

function typeLanguage(myRE: MyRE, lang: string): LangInputContent {
    const langInput = block(myRE, 0).firstContentInDescendant() as LangInputContent;
    langInput.setCursor(0, 0, true);
    langInput.updateLanguage(lang);
    return langInput;
}

async function settle(): Promise<void> {
    await Promise.resolve();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

describe('leaving the language input with a diagram language', () => {
    it('turns the code block into a mermaid diagram that keeps the code', async () => {
        const myRE = bootMyRE('```\ngraph TD\n```\n');
        typeLanguage(myRE, 'mermaid');

        block(myRE, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();

        expect(myRE.getState()).toEqual([
            { name: 'diagram', text: 'graph TD', meta: { type: 'mermaid', lang: 'yaml' } },
        ]);
    });

    it('gives a vega-lite diagram json as its code language', async () => {
        const myRE = bootMyRE('```\n{}\n```\n');
        typeLanguage(myRE, 'vega-lite');

        block(myRE, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();

        expect(myRE.getState()[0]).toMatchObject({ name: 'diagram', meta: { type: 'vega-lite', lang: 'json' } });
    });

    it('keys off the first word of the info string, like loading the fence', async () => {
        const myRE = bootMyRE('```\ngraph TD\n```\n');
        typeLanguage(myRE, 'mermaid title=x');

        block(myRE, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();

        expect(myRE.getState()[0]).toMatchObject({ name: 'diagram', meta: { type: 'mermaid' } });
    });

    it('moves the caret into the diagram code when it went into the code block', async () => {
        const myRE = bootMyRE('```\ngraph TD\n```\n');
        typeLanguage(myRE, 'mermaid');

        block(myRE, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();

        expect(myRE.editor.activeContentBlock?.outMostBlock?.blockName).toBe('diagram');
    });

    it('leaves the caret in another block the user moved to', async () => {
        const myRE = bootMyRE('```\ngraph TD\n```\n\nafter\n');
        typeLanguage(myRE, 'mermaid');
        const after = block(myRE, 1).firstContentInDescendant() as Content;

        after.setCursor(0, 0, true);
        await settle();

        expect(myRE.getState()[0].name).toBe('diagram');
        expect(myRE.editor.activeContentBlock).toBe(after);
    });
});

describe('the language input does not convert', () => {
    it('for a non-diagram language', async () => {
        const myRE = bootMyRE('```\ncode\n```\n');
        typeLanguage(myRE, 'python');

        block(myRE, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        await settle();

        expect(myRE.getState()).toEqual([
            { name: 'code-block', text: 'code', meta: { type: 'fenced', lang: 'python', fenceChar: '`' } },
        ]);
    });

    it('while the caret is still in the language input', async () => {
        const myRE = bootMyRE('```\ngraph TD\n```\n');
        typeLanguage(myRE, 'mermaid');

        await settle();

        expect(myRE.getState()[0].name).toBe('code-block');
    });

    it('when the document was replaced before the conversion ran', async () => {
        const myRE = bootMyRE('```\ngraph TD\n```\n');
        typeLanguage(myRE, 'mermaid');

        block(myRE, 0).lastContentInDescendant()!.setCursor(0, 0, true);
        myRE.setContent('replaced\n');
        await settle();

        expect(myRE.getState()).toEqual([{ name: 'paragraph', text: 'replaced' }]);
    });
});
