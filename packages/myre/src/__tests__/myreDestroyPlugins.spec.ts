// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// #3315: MyRE.destroy() hid visible float tools but never invoked each UI
// plugin's destroy(), so nodes appended to document.body in plugin
// constructors/init (float boxes, the image resize bar) leaked permanently.
// destroy() must iterate the registered plugins and call destroy() on each.

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) bootedHosts.pop()!.remove();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

describe('myRE.destroy — UI plugin cleanup (#3315)', () => {
    it('calls destroy() on every registered UI plugin', () => {
        const myRE = bootMyRE('hello\n');
        const destroyA = vi.fn();
        const destroyB = vi.fn()
    ;(myRE as unknown as { _uiPlugins: Record<string, unknown> })._uiPlugins = {
            a: { destroy: destroyA },
            b: { destroy: destroyB },
        };

        myRE.destroy();

        expect(destroyA).toHaveBeenCalledTimes(1);
        expect(destroyB).toHaveBeenCalledTimes(1);
    });

    it('does not throw for a plugin without a destroy() method', () => {
        const myRE = bootMyRE('hello\n')
    ;(myRE as unknown as { _uiPlugins: Record<string, unknown> })._uiPlugins = {
            legacy: {},
        };

        expect(() => myRE.destroy()).not.toThrow();
    });
});
