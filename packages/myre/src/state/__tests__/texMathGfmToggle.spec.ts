// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';

// Regression coverage for the live `texMathGfm` toggle.
// Toggling the preference drives `editor.setOptions({ texMathGfm }, true)`
// in the desktop renderer. Because tex_math_gfm is a PARSE-time option
// (markdownToState / walkTokens decide whether ```math becomes a math block),
// a render-only rebuild from the already-parsed state cannot reclassify an
// existing ```math fence. These specs pin that the toggle re-parses so a
// ```math block switches between code-block and math-block in both directions.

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
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string, options: Partial<ConstructorParameters<typeof MyRE>[1]> = {}): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, ...options } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

// eslint-disable-next-line ts/no-explicit-any
function firstBlock(myRE: MyRE): any {
    return myRE.getState()[0];
}

const MATH_FENCE = '```math\nx^2\n```\n';

describe('texMathGfm — live toggle re-parses ```math', () => {
    it('starts as a code block when tex_math_gfm is off', () => {
        const myRE = bootMyRE(MATH_FENCE, { texMathDollars: true, texMathGfm: false });
        expect(firstBlock(myRE).name).toBe('code-block');
    });

    it('promotes an existing ```math code block to a math block when toggled ON', () => {
        const myRE = bootMyRE(MATH_FENCE, { texMathDollars: true, texMathGfm: false });
        expect(firstBlock(myRE).name).toBe('code-block');

        myRE.setOptions({ texMathGfm: true }, true);

        expect(firstBlock(myRE).name).toBe('math-block');
        expect(firstBlock(myRE).meta.mathStyle).toBe('gfm');
    });

    it('demotes an existing ```math math block back to a code block when toggled OFF', () => {
        const myRE = bootMyRE(MATH_FENCE, { texMathDollars: true, texMathGfm: true });
        expect(firstBlock(myRE).name).toBe('math-block');

        myRE.setOptions({ texMathGfm: false }, true);

        expect(firstBlock(myRE).name).toBe('code-block');
        expect(firstBlock(myRE).meta.lang).toBe('math');
    });

    it('leaves $$ math blocks untouched across a toggle', () => {
        const myRE = bootMyRE('$$\nx^2\n$$\n', { texMathDollars: true, texMathGfm: false });
        expect(firstBlock(myRE).name).toBe('math-block');

        myRE.setOptions({ texMathGfm: true }, true);

        expect(firstBlock(myRE).name).toBe('math-block');
        expect(firstBlock(myRE).meta.mathStyle).toBe('');
    });
});
