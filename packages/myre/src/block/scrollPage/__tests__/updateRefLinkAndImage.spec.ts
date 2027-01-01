// @vitest-environment happy-dom

import type Content from '../../base/content';
import type TreeNode from '../../base/treeNode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../myre';

// updateRefLinkAndImage re-renders every block that references a label after
// its definition changes. The label is user text, so it must be matched
// literally (`[c++]` used to throw "Nothing to repeat" while loading the
// document) and with CommonMark's
// case-insensitive, whitespace-collapsed label matching.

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
    vi.restoreAllMocks();
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function contentBlocks(myRE: MyRE): Content[] {
    const blocks: Content[] = [];
    myRE.editor.scrollPage!.depthFirstTraverse((node: TreeNode) => {
        if (node.isContent())
            blocks.push(node as Content);
    });
    return blocks;
}

function refreshedTexts(myRE: MyRE, label: string): string[] {
    const blocks = contentBlocks(myRE);
    const spies = blocks.map(block => vi.spyOn(block, 'update'));
    myRE.editor.scrollPage!.updateRefLinkAndImage(label);
    return blocks.filter((_, i) => spies[i].mock.calls.length > 0).map(block => block.text);
}

describe('scrollPage.updateRefLinkAndImage', () => {
    it.each([
        ['c++'],
        ['a(b'],
        ['x[y'],
        ['1.0*'],
    ])('treats the label %s literally', (label) => {
        const myRE = bootMyRE(`[${label}]: https://example.com\n\nsee [${label}] here\n\nsee [other] here\n`);

        expect(refreshedTexts(myRE, label)).toEqual([`see [${label}] here`]);
    });

    it('does not treat regex metacharacters as wildcards', () => {
        const myRE = bootMyRE('[a.c]: https://example.com\n\nsee [abc]\n\nsee [a.c]\n');

        expect(refreshedTexts(myRE, 'a.c')).toEqual(['see [a.c]']);
    });

    it('matches references case-insensitively and across whitespace runs', () => {
        const myRE = bootMyRE('[Foo Bar]: https://example.com\n\nsee [FOO   bar]\n\nsee [foobar]\n');

        expect(refreshedTexts(myRE, 'foo bar')).toEqual(['see [FOO   bar]']);
    });

    it('distinguishes a colon after a link or image from a definition', () => {
        const link = '[link][ref]: detail';
        const image = '![icon][ref]: detail';
        const myRE = bootMyRE(`[ref]: ./icon.png "[ref]"\n\n${link}\n\n${image}\n`);
        expect(refreshedTexts(myRE, 'ref')).toEqual([link, image]);
    });

    it.each([
        ['strasse', 'Straße'],
        ['ΣΣΣ', 'Σςσ'],
        ['FFI', 'ﬃ'],
        ['𐐀', '𐐨'],
    ])('refreshes %s using the same case folding as the reference scanner', (label, lookup) => {
        const link = `see [文档][${lookup}]`;
        const image = `![标记][${lookup}]`;
        const myRE = bootMyRE(`${link}\n\n${image}\n\nsee [${lookup}x]\n`);
        expect(refreshedTexts(myRE, label)).toEqual([link, image]);
    });

    it('loads a document whose definition label contains metacharacters', () => {
        // Rendering the definition at init calls updateRefLinkAndImage, so the
        // unescaped regex used to throw out of MyRE#init.
        let myRE: MyRE | undefined;
        expect(() => {
            myRE = bootMyRE('[c++]: https://example.com\n\nsee [c++]\n');
        }).not.toThrow();
        expect(contentBlocks(myRE!).map(block => block.text)).toEqual([
            '[c++]: https://example.com',
            'see [c++]',
        ]);
    });
});
