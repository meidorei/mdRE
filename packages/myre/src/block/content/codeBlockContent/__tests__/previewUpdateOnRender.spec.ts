// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../../../myre';

// #1632 — re-rendering a math/diagram/html block via update() (the path taken
// by undo/redo: editor.applyTextEdit -> sd.update()) must refresh the rendered
// preview, not only the source text. inputHandler/backspaceHandler called
// _updatePreviewIfHave explicitly, but update() did not, so undoing an edit to
// a math block left a stale formula in the preview.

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

describe('math block preview refresh on update() (#1632)', () => {
    it('update() re-renders the preview after the text changes', () => {
        const myRE = bootMyRE('$$\nalpha\n$$\n');
        const preview = myRE.domNode.querySelector<HTMLElement>('.mu-math-preview')!;
        expect(preview).not.toBeNull();

        const content = myRE.editor.scrollPage!.firstContentInDescendant() as unknown as {
            text: string;
            update: () => void;
        };

        // Simulate what undo does: mutate the text and re-render via update()
        // WITHOUT going through inputHandler/backspaceHandler.
        content.text = 'omega';
        content.update();

        expect(preview.textContent).toContain('omega');
        expect(preview.textContent).not.toContain('alpha');
    });
});
