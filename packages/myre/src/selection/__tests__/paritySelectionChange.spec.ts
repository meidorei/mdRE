import type Content from '../../block/base/content';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';
// @vitest-environment happy-dom
import { createTextSelectionState } from '../state';

const bootedMyREs: MyRE[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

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

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}

function emitSelectionFor(myRE: MyRE, content: Content): Record<string, unknown> {
    let payload: Record<string, unknown> | null = null;
    myRE.on('selection-change', (p: unknown) => {
        payload = p as Record<string, unknown>;
    });
    myRE.editor.selection.setSelection(
        createTextSelectionState(
            {
                offset: 1,
                block: content,
                path: content.path,
            },
            {
                offset: 1,
                block: content,
                path: content.path,
            },
        ),
    );
    if (!payload)
        throw new Error('selection-change was not emitted');
    const { selection } = payload as { selection: { context: Record<string, unknown> } };
    return selection.context;
}

describe('parity PG1: selection-change block affiliation', () => {
    it(
        'PG1: selection-change payload exposes the ancestor block affiliation chain',
        () => {
            const myRE = bootMyRE('# Heading\n\nbody\n');
            const heading = myRE.editor.scrollPage!.firstContentInDescendant()!;
            const payload = emitSelectionFor(myRE, heading);

            // The payload carries an `affiliation` list of the ancestor block
            // types so the desktop Paragraph menu can light up.
            expect('affiliation' in payload).toBe(true);
            expect(Array.isArray(payload.affiliation)).toBe(true);
        },
    );

    it(
        'PG1: selection-change exposes the current block markdown type (h1), not just the selection kind',
        () => {
            const myRE = bootMyRE('# Heading\n\nbody\n');
            const heading = myRE.editor.scrollPage!.firstContentInDescendant()!;
            const payload = emitSelectionFor(myRE, heading);

            // A consumer can learn the cursor sits in an `h1` heading (so
            // `heading1MenuItem` can be checked) — the affiliation chain reports
            // the markdown block type, separate from the selection kind
            // (stored separately from the runtime context).
            const affiliation = payload.affiliation as Array<{ type: string }>;
            expect(affiliation.map(entry => entry.type)).toContain('h1');
        },
    );

    it(
        'PG1: selection-change exposes per-endpoint content-leaf block info (type + functionType)',
        () => {
            const myRE = bootMyRE('```js\nconst a = 1\n```\n');
            // `firstContentInDescendant` of a code block is the language-input
            // leaf; the code text lives in the last content leaf.
            const codeLeaf = myRE.editor.scrollPage!.lastContentInDescendant()!;
            const payload = emitSelectionFor(myRE, codeLeaf);

            // The desktop store keys `isCodeFences` / `isCodeContent` off
            // `start.type === 'span' && block.functionType === 'codeContent'`.
            const info = payload.anchorBlockInfo as {
                type: string;
                functionType?: string;
            };
            expect(info.type).toBe('span');
            expect(info.functionType).toBe('codeContent');
            const affiliation = payload.affiliation as Array<{ type: string }>;
            expect(affiliation.map(entry => entry.type)).toContain('pre');
        },
    );

    it(
        'PG1: selection-change surfaces list context (ul / li / loose / task) in affiliation',
        () => {
            const myRE = bootMyRE('- [ ] task\n');
            const leaf = myRE.editor.scrollPage!.firstContentInDescendant()!;
            const payload = emitSelectionFor(myRE, leaf);
            const affiliation = payload.affiliation as Array<{
                type: string;
                listType?: string;
                listItemType?: string;
                isLooseListItem?: boolean;
            }>;
            const list = affiliation.find(entry => entry.type === 'ul');
            const item = affiliation.find(entry => entry.type === 'li');

            expect(list).toBeTruthy();
            expect(list!.listType).toBe('task');
            expect(list!.isLooseListItem).toBe(false);
            expect(item).toBeTruthy();
            expect(item!.listItemType).toBe('task');
        },
    );

    it(
        'PG1: ordered-list items report listItemType "order" (not misclassified as bullet)',
        () => {
            const myRE = bootMyRE('1. one\n2. two\n');
            const leaf = myRE.editor.scrollPage!.firstContentInDescendant()!;
            const payload = emitSelectionFor(myRE, leaf);
            const affiliation = payload.affiliation as Array<{
                type: string;
                listType?: string;
                listItemType?: string;
            }>;

            expect(affiliation.find(e => e.type === 'ol')?.listType).toBe('order');
            // Bullet and ordered lists share the `list-item` block; the item's
            // discriminator must come from the parent list.
            expect(affiliation.find(e => e.type === 'li')?.listItemType).toBe('order');
        },
    );

    it(
        'PG1: loose lists report isLooseListItem true on both the list and the item',
        () => {
            const myRE = bootMyRE('- one\n\n- two\n');
            const leaf = myRE.editor.scrollPage!.firstContentInDescendant()!;
            const payload = emitSelectionFor(myRE, leaf);
            const affiliation = payload.affiliation as Array<{
                type: string;
                isLooseListItem?: boolean;
            }>;

            // Loose-ness lives on the list block; the `li` entry mirrors it.
            expect(affiliation.find(e => e.type === 'ul')?.isLooseListItem).toBe(true);
            expect(affiliation.find(e => e.type === 'li')?.isLooseListItem).toBe(true);
        },
    );
});
