// Integration specs must select the happy-dom environment in their own file.

import { afterEach, beforeEach } from 'vitest';
import { MyRE } from '../myre';

const bootedMyREs: MyRE[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

/**
 * Register the per-test MYRE_VERSION stub and automatic teardown of any MyRE
 * booted via `bootMyRE`. Call once at the top of a `describe` file.
 */
export function useMyREHarness(): void {
    beforeEach(() => {
        hadVersion = 'MYRE_VERSION' in window;
        originalVersion = window.MYRE_VERSION;
        window.MYRE_VERSION = 'test';
    });

    afterEach(() => {
        while (bootedMyREs.length)
            bootedMyREs.pop()!.destroy();
        if (hadVersion)
            window.MYRE_VERSION = originalVersion as string;
        else
            delete (window as Partial<Window>).MYRE_VERSION;
    });
}

/** Boot a MyRE editor on a fresh host from the given markdown. Auto-torn-down. */
export function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}
