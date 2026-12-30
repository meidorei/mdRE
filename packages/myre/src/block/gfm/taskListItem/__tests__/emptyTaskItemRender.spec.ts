// @vitest-environment happy-dom

import type Content from '../../../base/content';
import type Parent from '../../../base/parent';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../../../myre';

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();

    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, {} as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    myRE.setContent(markdown);
    bootedHosts.push(myRE.domNode);

    return myRE;
}

function taskListItems(myRE: MyRE): Parent[] {
    const result: Parent[] = [];

    const visit = (block: Parent) => {
        if (block.blockName === 'task-list-item')
            result.push(block);

        block.children?.forEach((child) => {
            if (child.isParent())
                visit(child as Parent);
        });
    };

    visit(myRE.editor.scrollPage as unknown as Parent);

    return result;
}

describe('task-list-item rendering', () => {
    it('renders empty task items with editable content blocks', () => {
        const myRE = bootMyRE('- [ ] a\n\n- [ ] \n- [ ] \n- [ ] \ntext\n');

        const items = taskListItems(myRE);
        expect(items).toHaveLength(4);
        expect(myRE.domNode.querySelectorAll('li.mu-task-list-item')).toHaveLength(4);
        expect(myRE.domNode.querySelectorAll('.mu-task-list-checkbox')).toHaveLength(4);

        const contentTexts = items.map(item =>
            (item.firstContentInDescendant() as Content | null)?.text,
        );
        expect(contentTexts).toEqual(['a', '', '', 'text']);
    });
});
