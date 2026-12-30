// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from 'vitest';
import { bootMyRE, useMyREHarness } from '../../__tests__/myreHarness';

useMyREHarness();

const controls: HTMLElement[] = [];

afterEach(() => {
    while (controls.length)
        controls.pop()!.remove();
});

for (const tag of ['input', 'textarea', 'select', 'contenteditable'] as const) {
    it(`does not intercept keys bubbling from an external ${tag}`, () => {
        const markdown = '![selected](https://example.com/image.png)\n';
        const myRE = bootMyRE(markdown);
        const image = myRE.domNode.querySelector<HTMLElement>('.mu-inline-image')!;
        image.dispatchEvent(new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        }));
        const before = myRE.getSelectionState();
        expect(before?.kind).toBe('image');
        const preview = vi.fn();
        myRE.on('preview-image', preview);
        const control = document.createElement(tag === 'contenteditable' ? 'div' : tag);
        if (tag === 'contenteditable')
            control.contentEditable = 'true';
        document.body.appendChild(control);
        controls.push(control);
        const target = tag === 'contenteditable'
            ? control.appendChild(document.createElement('span'))
            : control;

        for (const key of ['ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'Enter', ' ']) {
            const event = new KeyboardEvent('keydown', {
                key,
                bubbles: true,
                cancelable: true,
            });
            target.dispatchEvent(event);
            expect(event.defaultPrevented, key).toBe(false);
            expect(myRE.getSelectionState(), key).toEqual(before);
            expect(myRE.getMarkdown(), key).toBe(markdown);
        }
        expect(preview).not.toHaveBeenCalled();
    });
}

for (const key of ['ArrowLeft', 'ArrowRight']) {
    it(`still moves from the selected image into the document on ${key}`, () => {
        const raw = '![selected](https://example.com/image.png)';
        const myRE = bootMyRE(`${raw}\n`);
        const image = myRE.domNode.querySelector<HTMLElement>('.mu-inline-image')!;
        image.dispatchEvent(new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        }));
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
        });
        myRE.domNode.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(myRE.getSelectionState()?.kind).toBe('text');
    });
}
