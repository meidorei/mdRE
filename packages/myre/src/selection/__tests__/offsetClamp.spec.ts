// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';
import { getLegalOffset, getNodeAndOffset } from '../dom';

// Regression coverage for the `Failed to execute 'setStart' on 'Range'`
// crashes reported in #4575 / #4464 (offset past the rendered text after a
// re-render) and #4458 (offset 4294967295 = unsigned -1 from a corrupted
// browser selection). The legacy engine clamped the recorded offset to the
// node's legal range before touching the DOM Range API; the rewrite dropped
// that guard. `getLegalOffset` restores it.
describe('getLegalOffset', () => {
    it('clamps a text-node offset to the text length', () => {
        const text = document.createTextNode('abc');

        expect(getLegalOffset(text, 99)).toBe(3);
    });

    it('clamps an element-node offset to childNodes.length', () => {
        const el = document.createElement('span');
        el.appendChild(document.createTextNode('a'));
        el.appendChild(document.createElement('b'));

        expect(getLegalOffset(el, 99)).toBe(2);
    });

    it('coerces a negative offset to 0', () => {
        const text = document.createTextNode('abc');

        expect(getLegalOffset(text, -1)).toBe(0);
    });

    it('clamps the unsigned -1 offset (4294967295) to the text length', () => {
        const text = document.createTextNode('abc');

        expect(getLegalOffset(text, 4294967295)).toBe(3);
    });

    it('leaves an in-range offset unchanged', () => {
        const text = document.createTextNode('abcde');

        expect(getLegalOffset(text, 2)).toBe(2);
    });

    it('produces an offset Range.setStart accepts when getNodeAndOffset overflows', () => {
        const p = document.createElement('p');
        p.appendChild(document.createTextNode('hello'));
        document.body.appendChild(p);

        const { node, offset } = getNodeAndOffset(p, 999);
        const legal = getLegalOffset(node, offset);

        expect(legal).toBeLessThanOrEqual(
            node.nodeType === Node.TEXT_NODE
                ? (node as Text).length
                : node.childNodes.length,
        );
        expect(legal).toBeGreaterThanOrEqual(0);

        p.remove();
    });
});

describe('nested inline cursor lookup', () => {
    it('reads each subtree once and discards its lengths before the next edit', () => {
        const p = document.createElement('p');
        let span = p as HTMLElement;
        for (let i = 0; i < 120; ++i) {
            const child = document.createElement('span');
            span.append('x', child, 'y');
            span = child;
        }
        const leaf = document.createTextNode('中文📝');
        span.append(leaf);
        let reads = 0;
        Object.defineProperty(leaf, 'textContent', {
            get() {
                ++reads;
                return leaf.data;
            },
        });

        const point = getNodeAndOffset(p, 123);
        expect(point.node).toBe(leaf);
        expect(point.offset).toBe(3);
        expect(reads).toBeLessThanOrEqual(2);

        leaf.data = 'changed';
        const updated = getNodeAndOffset(p, 126);
        expect(updated.node).toBe(leaf);
        expect(updated.offset).toBe(6);
    });

    it('keeps the after-break affinity and ignores rendered previews in nested spans', () => {
        const p = document.createElement('p');
        p.innerHTML = '<b><i>ab</i><i><span>\n</span></i><em>文</em>'
            + '<span class="mu-math-render">math</span>'
            + '<span class="mu-ruby-render">ruby</span><u>尾</u></b>';
        const start = getNodeAndOffset(p, 3);
        expect(start.node).toBe(p.querySelector('em')!.firstChild);
        expect(start.offset).toBe(0);
        const end = getNodeAndOffset(p, 5);
        expect(end.node).toBe(p.querySelector('u')!.firstChild);
        expect(end.offset).toBe(1);
    });

    it('uses the raw image length and its following element at the right boundary', () => {
        const p = document.createElement('p');
        p.innerHTML = '<b><i class="mu-inline-image" data-raw="![a](x)">'
            + '<span class="mu-image-container"><img></span></i><em>after</em></b>';
        const before = getNodeAndOffset(p, 0);
        expect(before.node).toBe(p.querySelector('.mu-image-container'));
        expect(before.offset).toBe(0);
        const after = getNodeAndOffset(p, '![a](x)'.length);
        expect(after.node).toBe(p.querySelector('em'));
        expect(after.offset).toBe(0);
    });
});
