// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';
import { bootMyRE, useMyREHarness } from '../../../../__tests__/myreHarness';
import { isHiddenByFold, revealBlock } from '../../../folding';
import { ScrollPage } from '../../../scrollPage';
import { isFoldableHeading } from '../foldSection';

useMyREHarness();

const FOLD_TOGGLE_SELECTOR = '.mu-fold-toggle';
const FOLDED_CONTENT_SELECTOR = '.mu-folded-content';

function clickToggle(myRE: ReturnType<typeof bootMyRE>, index = 0): void {
    myRE.domNode.querySelectorAll(FOLD_TOGGLE_SELECTOR)[index]
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

describe('heading fold affordance', () => {
    it('renders a fold toggle on every heading', () => {
        const myRE = bootMyRE('# One\n\ntext\n\n## Two\n');
        const toggles = myRE.domNode.querySelectorAll(FOLD_TOGGLE_SELECTOR);

        expect(toggles.length).toBe(2);
    });

    it('exposes the toggle as an accessible, keyboard-focusable button', () => {
        const myRE = bootMyRE('# One\n\ntext\n');
        const toggle = myRE.domNode.querySelector<HTMLElement>(FOLD_TOGGLE_SELECTOR)!;

        expect(toggle.getAttribute('role')).toBe('button');
        expect(toggle.getAttribute('tabindex')).toBe('0');
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(toggle.getAttribute('aria-label')).toBeTruthy();
    });

    it('folds the section (blocks up to the next same-level heading) on click', () => {
        const myRE = bootMyRE('# One\n\nalpha\n\nbravo\n\n# Two\n\ncharlie\n');
        const firstToggle = myRE.domNode.querySelector<HTMLElement>(FOLD_TOGGLE_SELECTOR)!;

        firstToggle.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true }),
        );

        const folded = myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR);
        expect(folded.length).toBe(2);
        expect(firstToggle.getAttribute('aria-expanded')).toBe('false');
    });

    it('unfolds again on a second click', () => {
        const myRE = bootMyRE('# One\n\nalpha\n\nbravo\n\n# Two\n');
        const firstToggle = myRE.domNode.querySelector<HTMLElement>(FOLD_TOGGLE_SELECTOR)!;

        firstToggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        expect(myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR).length).toBeGreaterThan(0);

        firstToggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        expect(myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR).length).toBe(0);
        expect(firstToggle.getAttribute('aria-expanded')).toBe('true');
    });

    it('folds an h1 including nested deeper headings', () => {
        const myRE = bootMyRE('# One\n\nalpha\n\n## Sub\n\nbeta\n\n# Two\n');
        const firstToggle = myRE.domNode.querySelector<HTMLElement>(FOLD_TOGGLE_SELECTOR)!;

        firstToggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        expect(myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR).length).toBe(3);
    });

    it('keeps a still-folded inner section hidden after unfolding its ancestor', () => {
        // Regression (CodeRabbit): fold inner ## B, then fold # A, then unfold
        // # A. B is still folded, so B's own content must stay hidden — unfolding
        // A must not reveal content owned by a still-folded descendant.
        const myRE = bootMyRE('# A\n\na\n\n## B\n\nbeta1\n\nbeta2\n');
        const toggles = myRE.domNode.querySelectorAll<HTMLElement>(FOLD_TOGGLE_SELECTOR);
        const [toggleA, toggleB] = Array.from(toggles);

        const bParagraphs = () =>
            Array.from(myRE.domNode.querySelectorAll('p'))
                .filter(p => /beta/.test(p.textContent ?? ''));

        const click = (el: HTMLElement) =>
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        click(toggleB); // fold inner ## B
        expect(bParagraphs().every(p => p.classList.contains('mu-folded-content'))).toBe(true);

        click(toggleA); // fold ancestor # A (hides B and its content too)
        click(toggleA); // unfold ancestor # A

        expect(bParagraphs().every(p => p.classList.contains('mu-folded-content'))).toBe(true);
    });
});

describe('folded sections during editing and navigation', () => {
    it('reveals the former section when Backspace converts its heading', async () => {
        const myRE = bootMyRE('# A\n\nsecret\n\n# B\n');
        const heading = myRE.editor.scrollPage!.children.head!;
        if (!heading.isParent())
            throw new Error('Expected heading block');
        clickToggle(myRE);
        const content = heading.firstContentInDescendant()!;
        content.setCursor(0, 0, true);
        content.backspaceHandler(new KeyboardEvent('keydown', { key: 'Backspace', cancelable: true }));

        expect(myRE.domNode.querySelectorAll(FOLD_TOGGLE_SELECTOR)).toHaveLength(1);
        expect(myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)).toHaveLength(0);
        await expect.poll(() => myRE.getMarkdown()).toBe('A\n\nsecret\n\n# B\n');
    });

    it('keeps a nested section folded when its folded ancestor is deleted', () => {
        const myRE = bootMyRE('# A\n\nalpha\n\n## B\n\nbeta\n\n# C\n');
        clickToggle(myRE, 1);
        clickToggle(myRE);
        myRE.editor.scrollPage!.children.head!.remove();

        expect([...myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)].map(node => node.textContent)).toEqual(['beta']);
    });

    it('updates visibility when inserting a block into a folded section', () => {
        const myRE = bootMyRE('# A\n\nsecret\n\n# B\n');
        const heading = myRE.editor.scrollPage!.children.head!;
        if (!heading.isParent())
            throw new Error('Expected heading block');
        clickToggle(myRE);
        const paragraph = ScrollPage.loadBlock('paragraph').create(myRE, { name: 'paragraph', text: 'new' });
        heading.parent!.insertAfter(paragraph, heading);

        expect(paragraph.domNode?.classList.contains('mu-folded-content')).toBe(true);
        clickToggle(myRE);
        expect(myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)).toHaveLength(0);
    });

    it('keeps edits outside the captured section visible until refolding', () => {
        const myRE = bootMyRE('# A\n\nalpha\n\n# B\n\nbeta\n');
        clickToggle(myRE);
        const boundary = myRE.editor.scrollPage!.children.tail!.prev!;
        if (!boundary.isParent())
            throw new Error('Expected heading block');
        boundary.replaceWith(ScrollPage.loadBlock('atx-heading').create(myRE, { name: 'atx-heading', text: '## B', meta: { level: 2 } }));

        expect(myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)).toHaveLength(1);
        clickToggle(myRE);
        clickToggle(myRE);
        expect(myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)).toHaveLength(3);
    });

    it('stops at an equal-level Setext heading', () => {
        const myRE = bootMyRE('# A\n\nalpha\n\nB\n===\n\nbravo\n');
        clickToggle(myRE);

        expect([...myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)].map(node => node.textContent)).toEqual(['alpha']);
    });

    it('skips hidden content during ordinary ArrowRight navigation', () => {
        const myRE = bootMyRE('# A\n\nsecret\n\n# B\n');
        const content = myRE.editor.scrollPage!.firstContentInDescendant()!;
        content.setCursor(content.text.length, content.text.length, true);
        clickToggle(myRE);
        content.arrowHandler(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));

        expect(myRE.editor.activeContentBlock?.text).toBe('# B');
        expect(myRE.editor.activeContentBlock?.domNode?.closest(FOLDED_CONTENT_SELECTOR)).toBeNull();
        expect(myRE.domNode.querySelector(FOLD_TOGGLE_SELECTOR)?.getAttribute('aria-expanded')).toBe('false');
    });

    it('moves an existing caret out of content being folded', () => {
        const myRE = bootMyRE('# A\n\nsecret\n');
        const body = myRE.editor.scrollPage!.lastContentInDescendant()!;
        body.setCursor(2, 2, true);
        clickToggle(myRE);

        expect(myRE.editor.activeContentBlock?.text).toBe('# A');
        expect(myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)).toHaveLength(1);
    });

    it('expands all sections during find-in-document', () => {
        const myRE = bootMyRE('# A\n\nsecret one\n\n# B\n\nsecret two\n');
        clickToggle(myRE);
        clickToggle(myRE, 1);
        const result = myRE.search('secret', { isRegexp: false });

        expect(result.matches).toHaveLength(2);
        expect(result.matches[0].block.domNode?.closest(FOLDED_CONTENT_SELECTOR)).toBeNull();
        expect(result.matches[1].block.domNode?.closest(FOLDED_CONTENT_SELECTOR)).toBeNull();
        myRE.find('next');
        expect(result.matches[1].block.domNode?.closest(FOLDED_CONTENT_SELECTOR)).toBeNull();
    });

    it('reveals nested headings for TOC navigation without expanding the target section', () => {
        const myRE = bootMyRE('# A\n\n## B\n\nsecret\n');
        clickToggle(myRE, 1);
        clickToggle(myRE);
        const target = myRE.domNode.querySelector('h2')!;
        myRE.revealElement(target);

        expect(target.classList.contains('mu-folded-content')).toBe(false);
        expect(target.querySelector(FOLD_TOGGLE_SELECTOR)?.getAttribute('aria-expanded')).toBe('false');
        expect([...myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)].map(node => node.textContent)).toEqual(['secret']);
    });

    it('leaves an earlier captured fold intact when revealing a later section', () => {
        const myRE = bootMyRE('# A\n\nalpha\n\n# B\n\nbeta\n');
        clickToggle(myRE);
        const boundary = myRE.editor.scrollPage!.children.tail!.prev!;
        if (!boundary.isParent())
            throw new Error('Expected heading block');
        boundary.replaceWith(ScrollPage.loadBlock('atx-heading').create(myRE, { name: 'atx-heading', text: '## B', meta: { level: 2 } }));
        clickToggle(myRE, 1);
        myRE.editor.scrollPage!.lastContentInDescendant()!.setCursor(1, 1, true);

        expect(myRE.domNode.querySelector(FOLD_TOGGLE_SELECTOR)?.getAttribute('aria-expanded')).toBe('false');
        expect([...myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)].map(node => node.textContent)).toEqual(['alpha']);
    });

    it('reveals containing folds across blockquote boundaries before selection', () => {
        const myRE = bootMyRE('# Outer\n\n> ## Inner\n>\n> secret\n');
        const body = myRE.editor.scrollPage!.lastContentInDescendant()!;
        clickToggle(myRE, 1);
        clickToggle(myRE);
        body.setCursor(1, 1, true);

        expect(myRE.domNode.querySelectorAll(FOLDED_CONTENT_SELECTOR)).toHaveLength(0);
        expect(myRE.editor.selection.anchorBlock).toBe(body);
    });

    it('keeps fold state out of markdown and document state', () => {
        const myRE = bootMyRE('# A\n\nsecret\n');
        const before = myRE.getState();
        clickToggle(myRE);

        expect(myRE.getState()).toEqual(before);
        expect(myRE.getMarkdown()).toBe('# A\n\nsecret\n');
    });

    it.each(['Enter', ' '])('activates the fold button with %j', (key) => {
        const myRE = bootMyRE('# A\n\nsecret\n');
        const button = myRE.domNode.querySelector(FOLD_TOGGLE_SELECTOR)!;
        button.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        expect(button.getAttribute('aria-expanded')).toBe('false');
        button.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        expect(button.getAttribute('aria-expanded')).toBe('true');
    });
});

describe('fold state is independent of DOM classes', () => {
    it('reveals nested sections with missing presentation classes', () => {
        const myRE = bootMyRE('# Outer\n\n> ## Inner\n>\n> secret\n');
        const body = myRE.editor.scrollPage!.lastContentInDescendant()!;
        clickToggle(myRE, 1);
        clickToggle(myRE);
        for (const element of myRE.domNode.querySelectorAll('.mu-folded, .mu-folded-content'))
            element.classList.remove('mu-folded', 'mu-folded-content');

        expect(isHiddenByFold(body)).toBe(true);
        revealBlock(body);
        expect(isHiddenByFold(body)).toBe(false);
        myRE.editor.scrollPage!.depthFirstTraverse((block) => {
            if (isFoldableHeading(block))
                expect(block.folded).toBe(false);
        });
    });

    it('ignores misleading classes when navigating and revealing visible content', () => {
        const myRE = bootMyRE('# A\n\nsecret\n\n# B\n\nvisible\n');
        const root = myRE.editor.scrollPage!;
        const first = root.firstContentInDescendant()!;
        const last = root.lastContentInDescendant()!;
        clickToggle(myRE);
        myRE.domNode.querySelector(FOLDED_CONTENT_SELECTOR)!.classList.remove('mu-folded-content');
        last.parent!.domNode!.classList.add('mu-folded-content');
        last.parent!.prev!.domNode!.classList.add('mu-folded-content');

        expect(isHiddenByFold(last)).toBe(false);
        expect(first.nextContentInContext()?.text).toBe('secret');
        const next = first.nextContentInContext(true)!;
        expect(next.text).toBe('# B');
        expect(next.previousContentInContext()?.text).toBe('secret');
        expect(next.previousContentInContext(true)).toBe(first);
        revealBlock(last);
        const heading = root.children.head!;
        expect(isFoldableHeading(heading) && heading.folded).toBe(true);
    });

    it('moves the caret out of a folded section even if its class update is missing', () => {
        const myRE = bootMyRE('# A\n\nsecret\n');
        const body = myRE.editor.scrollPage!.lastContentInDescendant()!;
        body.setCursor(2, 2, true);
        const toggle = vi.spyOn(body.parent!.domNode!.classList, 'toggle').mockReturnValue(false);
        try {
            clickToggle(myRE);
            expect(isHiddenByFold(body)).toBe(true);
            expect(myRE.editor.activeContentBlock?.text).toBe('# A');
        }
        finally {
            toggle.mockRestore();
        }
    });
});

describe('heading attachment lifetime', () => {
    it.each(['# Heading\n\nbody\n', '> # Heading\n>\n> body\n'])(
        'does not retain heading controls after deleting their block: %j',
        (markdown) => {
            const myRE = bootMyRE(markdown);
            const buttons = [...myRE.domNode.querySelectorAll('.mu-fold-toggle, .mu-copy-header-link')];
            expect(buttons).toHaveLength(2);
            const buttonTargets = new Set<EventTarget>(buttons);
            myRE.editor.scrollPage!.children.head!.remove();

            expect(buttons.every(button => !button.isConnected)).toBe(true);
            expect(myRE.eventCenter.events.filter(event => buttonTargets.has(event.target))).toHaveLength(0);
        },
    );

    it('keeps controls working when an existing heading is moved', () => {
        const myRE = bootMyRE('# Heading\n\nbody\n');
        const root = myRE.editor.scrollPage!;
        const heading = root.children.head!;
        heading.insertInto(root);
        clickToggle(myRE);
        expect(isFoldableHeading(heading) && heading.folded).toBe(true);
        clickToggle(myRE);
        expect(isFoldableHeading(heading) && heading.folded).toBe(false);
    });
});
