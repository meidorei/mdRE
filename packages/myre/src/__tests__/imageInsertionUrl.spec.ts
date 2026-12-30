// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';
import { tokenizer } from '../inline/lexer';
import { bootMyRE, useMyREHarness } from './myreHarness';

useMyREHarness();

describe('inserting images preserves the requested destination', () => {
    it.each([
        ['/tmp/a&copy;.png', '/tmp/a&copy;.png'],
        ['https://example.com/a&copy;.png', 'https://example.com/a&copy;.png'],
        ['https://example.com/a&amp;.png', 'https://example.com/a&amp;.png'],
        ['https://example.com/a.png?first=1&copy;=2', 'https://example.com/a.png?first=1&copy;=2'],
        ['https://example.com/a&copy;.svg#icon', 'https://example.com/a&copy;.svg#icon'],
        ['https://example.com/图 &copy;.png#icon', 'https://example.com/%E5%9B%BE%20&copy;.png#icon'],
        ['https://example.com/a.png?first=1&second=2', 'https://example.com/a.png?first=1&second=2'],
    ])('keeps %j through insertion, history and reload', (src, expected) => {
        const myRE = bootMyRE('before\n');
        const block = myRE.editor.scrollPage!.firstContentInDescendant()!;
        block.setCursor(block.text.length, block.text.length, true);
        myRE.transact(() => myRE.insertImage({ src, alt: 'alt' }));
        const changed = myRE.getMarkdown();
        expect(tokenizer(changed).find(token => token.type === 'image')).toMatchObject({ attrs: { src: expected } });

        myRE.undo();
        expect(myRE.getMarkdown()).toBe('before\n');
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(changed);
        myRE.setContent(changed);
        expect(tokenizer(myRE.getMarkdown()).find(token => token.type === 'image')).toMatchObject({ attrs: { src: expected } });
    });
});
