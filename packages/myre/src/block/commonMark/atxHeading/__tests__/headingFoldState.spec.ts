// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';
import { bootMyRE, useMyREHarness } from '../../../../__tests__/myreHarness';
import { ScrollPage } from '../../../scrollPage';

useMyREHarness();

function clickToggle(myRE: ReturnType<typeof bootMyRE>, index = 0): void {
    myRE.domNode.querySelectorAll('.mu-fold-toggle')[index]
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

describe('heading fold view snapshots', () => {
    it('restores nested folds after rebuilding without changing document state or history', () => {
        const markdown = '# A\n\nalpha\n\n## B\n\nbeta\n\n# C\n';
        const myRE = bootMyRE(markdown);
        const json = myRE.getState();
        clickToggle(myRE, 1);
        clickToggle(myRE);
        const folds = myRE.getHeadingFoldState();
        expect(folds).toHaveLength(2);

        myRE.setContent('# Other\n\nother\n');
        expect(myRE.getHeadingFoldState()).toEqual([]);
        myRE.setContent(markdown);
        const changed = vi.fn();
        myRE.on('json-change', changed);
        const history = myRE.getHistory();
        myRE.setHeadingFoldState(folds);

        expect(myRE.domNode.querySelectorAll('.mu-folded-content')).toHaveLength(3);
        clickToggle(myRE);
        expect([...myRE.domNode.querySelectorAll('.mu-folded-content')].map(node => node.textContent)).toEqual(['beta']);
        expect(myRE.getMarkdown()).toBe(markdown);
        expect(myRE.getState()).toEqual(json);
        expect(myRE.getHistory()).toEqual(history);
        expect(changed).not.toHaveBeenCalled();
    });

    it('restores headings inside containers with duplicate titles', () => {
        const markdown = '> # A\n>\n> alpha\n\n# A\n\nbeta\n';
        const myRE = bootMyRE(markdown);
        clickToggle(myRE);
        const folds = myRE.getHeadingFoldState();
        myRE.setContent(markdown);
        myRE.setHeadingFoldState(folds);

        expect([...myRE.domNode.querySelectorAll('.mu-folded-content')].map(node => node.textContent)).toEqual(['alpha']);
        expect(myRE.domNode.querySelectorAll('.mu-fold-toggle')[1].getAttribute('aria-expanded')).toBe('true');
        expect(myRE.getHeadingFoldState()).toEqual(folds);
    });

    it('preserves captured tails when an edited boundary no longer ends the section', () => {
        const myRE = bootMyRE('# A\n\nalpha\n\n# B\n\nbeta\n');
        clickToggle(myRE);
        const boundary = myRE.editor.scrollPage!.children.tail!.prev!;
        if (!boundary.isParent())
            throw new Error('Expected heading block');
        boundary.replaceWith(ScrollPage.loadBlock('atx-heading').create(myRE, { name: 'atx-heading', text: '## B', meta: { level: 2 } }));
        myRE.flush();
        const folds = myRE.getHeadingFoldState();
        myRE.setContent(myRE.getMarkdown());
        myRE.setHeadingFoldState(folds);

        expect([...myRE.domNode.querySelectorAll('.mu-folded-content')].map(node => node.textContent)).toEqual(['alpha']);
        myRE.setHeadingFoldState([]);
        expect(myRE.domNode.querySelectorAll('.mu-folded-content')).toHaveLength(0);
        expect(myRE.getHeadingFoldState()).toEqual([]);
    });
});
