// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';

// Clearing a code block's language, or setting one Prism does not know, has to
// drop the markup the previous grammar produced — those are exactly the cases
// where the block must fall back to plain text. The `lang` setter used to
// re-render only when Prism reported `loaded` or `cached`, so both of them left
// the old highlighting on screen (#5515).

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

interface ICodeBlock {
    lang: string;
    lastContentInDescendant: () => { update: () => void };
}

function codeBlockOf(myRE: MyRE): ICodeBlock {
    let target: ICodeBlock | null = null;
    const visit = (block: {
        constructor: { blockName?: string };
        children?: { forEach: (cb: (b: unknown) => void) => void };
    }) => {
        if (block.constructor.blockName === 'code-block')
            target ??= block as unknown as ICodeBlock;
        block.children?.forEach(b => visit(b as typeof block));
    };
    visit(myRE.editor.scrollPage as unknown as Parameters<typeof visit>[0]);
    if (!target)
        throw new Error('code-block not found');
    return target;
}

function tokenCount(myRE: MyRE): number {
    return myRE.domNode.querySelectorAll('.mu-codeblock-content span.token').length;
}

/**
 * Let the `lang` setter's loadLanguage promise chain settle — including the
 * rAF `CodeBlock.create` uses to seed the language after the tree is wired.
 */
async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++)
        await Promise.resolve();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    for (let i = 0; i < 5; i++)
        await Promise.resolve();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
}

const JS_FENCE = '```js\nconst x = 1\n```\n';

describe('code block re-render on language change (#5515)', () => {
    it('highlights to begin with', async () => {
        const myRE = bootMyRE(JS_FENCE);
        await settle();

        expect(tokenCount(myRE)).toBeGreaterThan(0);
    });

    it('drops the highlighting when the language is cleared', async () => {
        const myRE = bootMyRE(JS_FENCE);
        await settle();
        expect(tokenCount(myRE)).toBeGreaterThan(0);

        codeBlockOf(myRE).lang = '';
        await settle();

        expect(tokenCount(myRE)).toBe(0);
        expect(myRE.domNode.querySelector('.mu-codeblock-content')!.textContent).toBe('const x = 1');
    });

    it('drops the highlighting when the language is unknown to Prism', async () => {
        const myRE = bootMyRE(JS_FENCE);
        await settle();
        expect(tokenCount(myRE)).toBeGreaterThan(0);

        codeBlockOf(myRE).lang = 'notalanguage';
        await settle();

        expect(tokenCount(myRE)).toBe(0);
    });

    // The language input calls the setter on every keystroke, so typing a name
    // Prism does not have walks through a run of unknown prefixes. The block
    // already reads as plain text after the first of them; re-rendering for the
    // rest is pure waste, and on a large block a visible one.
    it('does not re-render again while an unknown language is being typed', async () => {
        const myRE = bootMyRE(JS_FENCE);
        await settle();
        const codeBlock = codeBlockOf(myRE);
        const content = codeBlock.lastContentInDescendant();
        const update = vi.spyOn(content, 'update');

        for (const prefix of ['n', 'no', 'not', 'nota', 'notal', 'notala']) {
            codeBlock.lang = prefix;
            await settle();
        }

        expect(update).toHaveBeenCalledTimes(1);
        expect(tokenCount(myRE)).toBe(0);
    });

    it('does not re-render when the same known language is set again', async () => {
        const myRE = bootMyRE(JS_FENCE);
        await settle();
        const codeBlock = codeBlockOf(myRE);
        const update = vi.spyOn(codeBlock.lastContentInDescendant(), 'update');

        codeBlock.lang = 'js';
        await settle();

        expect(update).not.toHaveBeenCalled();
        expect(tokenCount(myRE)).toBeGreaterThan(0);
    });

    it('still re-highlights when the language changes to another known one', async () => {
        const myRE = bootMyRE(JS_FENCE);
        await settle();
        const asJs = tokenCount(myRE);

        codeBlockOf(myRE).lang = 'css';
        await settle();

        // `const x = 1` tokenizes differently under css than under js; what
        // matters is that the render followed the language.
        expect(tokenCount(myRE)).not.toBe(asJs);
    });
});
