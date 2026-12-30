// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';

// #2938 part 2: `myRE.flush()` makes a same-frame edit durable before the
// document is swapped out (a tab switch calls setContent within the same frame
// as the last keystroke). Drives the real typing path: `content.text = ...`
// queues an op + schedules a requestAnimationFrame; the op lands only when that
// frame fires — unless flushed first.

const hosts: HTMLElement[] = [];
beforeEach(() => {
    window.MYRE_VERSION = 'test';
});
afterEach(() => {
    while (hosts.length)
        hosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
});

function boot(md: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown: md } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    hosts.push(myRE.domNode);
    return myRE;
}

function nextFrame(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

describe('myRE.flush() — make pending edits durable synchronously (#2938)', () => {
    it('applies a queued edit and emits json-change synchronously', () => {
        const myRE = boot('hello\n');
        const leaf = myRE.editor.scrollPage!.firstContentInDescendant() as Content;

        let changes = 0;
        myRE.eventCenter.on('json-change', () => {
            changes += 1;
        });

        leaf.text = 'hello world'; // queued, not yet applied
        expect(myRE.getMarkdown().trim()).toBe('hello');
        expect(changes).toBe(0);

        myRE.flush();

        expect(myRE.getMarkdown().trim()).toBe('hello world');
        expect(changes).toBe(1);
    });

    it('flushing before setContent persists the outgoing edit (no loss, no double-flush)', async () => {
        const myRE = boot('hello\n');
        const leaf = myRE.editor.scrollPage!.firstContentInDescendant() as Content;

        const captured: string[] = [];
        myRE.eventCenter.on('json-change', () => {
            captured.push(myRE.getMarkdown().trim());
        });

        leaf.text = 'hello world'; // pending

        // Tab-switch sequence: flush the outgoing doc FIRST, then swap.
        myRE.flush();
        expect(captured).toEqual(['hello world']); // outgoing edit captured

        myRE.setContent('B\n');
        await nextFrame();
        await nextFrame();

        expect(captured).toEqual(['hello world']);
        expect(myRE.getMarkdown().trim()).toBe('B');
    });

    it('is a no-op when nothing is pending', () => {
        const myRE = boot('hello\n');
        let changes = 0;
        myRE.eventCenter.on('json-change', () => {
            changes += 1;
        });

        myRE.flush();
        myRE.flush();

        expect(changes).toBe(0);
        expect(myRE.getMarkdown().trim()).toBe('hello');
    });

    it('edits keep flushing normally after a flush', async () => {
        const myRE = boot('hello\n');
        const leaf = myRE.editor.scrollPage!.firstContentInDescendant() as Content;

        leaf.text = 'one';
        myRE.flush();
        expect(myRE.getMarkdown().trim()).toBe('one');

        const leaf2 = myRE.editor.scrollPage!.firstContentInDescendant() as Content;
        leaf2.text = 'two';
        expect(myRE.getMarkdown().trim()).toBe('one'); // still deferred
        await nextFrame();
        expect(myRE.getMarkdown().trim()).toBe('two');
    });
});
