// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { MyRE } from '../../../../myre';

// The `meta.lang` field now holds the whole fenced info string; the language
// used for the `language-*` class / Prism is derived as its first word
// (`firstWordOfInfo`). A multi-word info string must therefore neither crash
// the renderer (a space in `classList.add(`language-${lang}`)` would throw) nor
// leak the attributes into the class. The async Prism highlight itself is
// rAF-driven and does not run under happy-dom, so the highlighted class is
// checked in the real app (see the plan's manual verification); here we lock
// the crash-safety and the live-block round-trip.

function boot(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    return myRE;
}

describe('code fence info string through the live block', () => {
    it('does not crash on a language + attributes info string', () => {
        expect(() => boot('```js title="app.js"\nconst a = 1\n```\n')).not.toThrow();
    });

    it('does not crash on a Pandoc attribute info string', () => {
        expect(() => boot('```{example, listing1-name}\nx\n```\n')).not.toThrow();
    });

    it('never builds a language class token containing a space', () => {
        const myRE = boot('```js title="app.js"\nconst a = 1\n```\n');
        expect(myRE.domNode!.innerHTML).not.toContain('language-js title');
    });

    it('round-trips the full info string through the live block', () => {
        const myRE = boot('```js title="app.js"\nconst a = 1\n```\n');
        expect(myRE.getMarkdown()).toContain('```js title="app.js"');
    });
});
