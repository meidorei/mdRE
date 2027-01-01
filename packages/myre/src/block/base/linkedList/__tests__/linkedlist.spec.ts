import type { Nullable } from '../../../../types';

import type { ILinkedNode } from '../linkedNode';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LinkedList } from '../linkedList';

interface IMockNode extends ILinkedNode {
    value: number;
}

function createLinkedNode(): IMockNode {
    const value = Math.random();

    return {
        value,
        prev: null,
        next: null,
    };
}

describe('test LinkedList', () => {
    let linkedList: Nullable<LinkedList<IMockNode>> = null;

    beforeEach(() => {
        linkedList = new LinkedList();
    });

    afterEach(() => {
        linkedList = null;
    });

    describe('basic use of append', () => {
        it('should append a node and the length is 1', () => {
            const node1 = createLinkedNode();

            expect(linkedList).not.toBeNull();

            linkedList?.append(node1);

            expect(linkedList?.length).toBe(1);
            expect(linkedList?.head).toEqual(node1);
            expect(linkedList?.tail).toEqual(node1);
        });
    });

    describe('basic use of method append', () => {
        it('should append two nodes and the length is 2', () => {
            const node2 = createLinkedNode();
            const node3 = createLinkedNode();
            linkedList?.append(node2, node3);

            expect(linkedList?.length).toBe(2);
            expect(linkedList?.head).toEqual(node2);
            expect(linkedList?.tail).toEqual(node3);
        });
    });

    describe('basic use of method insertBefore', () => {
        it('should work correctly when insert some nodes', () => {
            const node1 = createLinkedNode();
            const node2 = createLinkedNode();
            const node3 = createLinkedNode();
            linkedList?.insertBefore(node1);

            expect(node1.prev).toBe(null);
            expect(node1.next).toBe(null);
            expect(linkedList?.head).toEqual(node1);
            expect(linkedList?.tail).toEqual(node1);
            linkedList?.insertBefore(node2, node1);
            expect(node2.next).toBe(node1);
            expect(node1.prev).toBe(node2);
            expect(linkedList?.head).toEqual(node2);
            expect(linkedList?.tail).toEqual(node1);
            linkedList?.insertBefore(node3);
            expect(node3.prev).toBe(node1);
            expect(node1.next).toBe(node3);
            expect(linkedList?.tail).toBe(node3);
            expect(linkedList?.length).toBe(3);
        });
    });

    describe('linkedList method `contains`', () => {
        it('should work correctly in LinkedList method `contains`', () => {
            const node = createLinkedNode();
            linkedList?.insertBefore(node);

            expect(linkedList?.contains(node)).toBeTruthy();
        });
    });

    describe('linkedList method `offset`', () => {
        it('should work correctly in LinkedList method `offset`', () => {
            const nodes: Record<string, IMockNode> = {};
            for (const i of [...Array.from({ length: 5 })].map((_, index) => index)) {
                nodes[`node${i}`] = createLinkedNode();
                linkedList?.insertBefore(nodes[`node${i}`]);
                expect(linkedList?.offset(nodes[`node${i}`])).toBe(i);
            }

            const isolatedNode = createLinkedNode();
            expect(linkedList?.offset(isolatedNode)).toBe(-1);
        });
    });

    describe('linkedList method `remove`', () => {
        it('should work correctly in LinkedList method `remove`', () => {
            const node = createLinkedNode();
            linkedList?.append(node);
            expect(linkedList?.contains(node)).toBeTruthy();
            linkedList?.remove(node);
            expect(linkedList?.contains(node)).toBeFalsy();
        });
    });

    describe('linkedList method `find`', () => {
        it('should work correctly in LinkedList method `find`', () => {
            const node = createLinkedNode();
            linkedList?.append(node);
            expect(linkedList?.find(0)).toBe(node);
            expect(linkedList?.find(1)).toBeFalsy();
        });
    });

    describe('linkedList method `forEach`', () => {
        it('should work correctly in LinkedList method `forEach`', () => {
            const nodes: Record<string, IMockNode> = {};
            for (const i of [...Array.from({ length: 5 })].map((_, index) => index)) {
                nodes[`node${i}`] = createLinkedNode();
                linkedList?.insertBefore(nodes[`node${i}`]);
            }
            linkedList?.forEach((node, i) => {
                expect(nodes[`node${i}`]).toBe(node);
            });
        });
    });

    describe('linkedList method `forEachAt`', () => {
        it('should work correctly in LinkedList method `forEachAt`', () => {
            const nodes: Record<string, IMockNode> = {};
            for (const i of [...Array.from({ length: 5 })].map((_, index) => index)) {
                nodes[`node${i}`] = createLinkedNode();
                linkedList?.insertBefore(nodes[`node${i}`]);
            }
            let count = 0;
            linkedList?.forEachAt(1, 2, (node, i) => {
                count++;
                expect(nodes[`node${i}`]).toBe(node);
            });
            expect(count).toBe(2);
        });
    });

    describe('linkedList method `map`', () => {
        it('should work correctly in LinkedList method `map`', () => {
            const nodes: Record<string, IMockNode> = {};
            for (const i of [...Array.from({ length: 5 })].map((_, index) => index)) {
                nodes[`node${i}`] = createLinkedNode();
                linkedList?.insertBefore(nodes[`node${i}`]);
            }

            const array = linkedList?.map((_node, i) => i);
            expect(linkedList?.length).toEqual(array?.length);
        });
    });

    describe('linkedList method `reduce`', () => {
        it('should work correctly in LinkedList method `reduce`', () => {
            const anotherLinkedList = new LinkedList();
            const nodes: Record<string, IMockNode> = {};
            for (const i of [...Array.from({ length: 5 })].map((_, index) => index)) {
                nodes[`node${i}`] = createLinkedNode();
                linkedList?.insertBefore(nodes[`node${i}`]);
            }
            linkedList?.reduce((_acc, node, _i) => {
                anotherLinkedList.insertBefore(node);

                return anotherLinkedList;
            }, anotherLinkedList);

            for (const node of linkedList!.iterator())
                linkedList?.remove(node);

            expect(anotherLinkedList.length).toBe(5);
            expect(linkedList?.length).toBe(0);
        });
    });
});

describe('cursor lookups on long sibling lists', () => {
    it('appends more siblings than fit in a single call argument list', () => {
        const list = new LinkedList<IMockNode>();
        const nodes = Array.from({ length: 150000 }, (_, value) => ({ value, prev: null, next: null }));
        list.appendMany(nodes);
        expect(list.length).toBe(nodes.length);
        expect(list.head).toBe(nodes[0]);
        expect(list.tail).toBe(nodes[nodes.length - 1]);
        expect(list.find(75000)).toBe(nodes[75000]);
    });

    it('walks from the last known position to nearby section boundaries in either direction', () => {
        const list = new LinkedList<IMockNode>();
        const nodes = Array.from({ length: 1000 }, createLinkedNode);
        list.appendMany(nodes);
        expect(list.offset(nodes[500])).toBe(500);
        Object.defineProperty(nodes[2], 'next', {
            get: () => { throw new Error('unexpected scan from the beginning'); },
        });
        expect(list.offset(nodes[512])).toBe(512);
        expect(list.offset(nodes[503])).toBe(503);
        expect(list.offset(nodes[506])).toBe(506);
    });

    it('stays near the splice when replaying a long paste in either direction', () => {
        const list = new LinkedList<IMockNode>();
        const nodes = Array.from({ length: 10_000 }, createLinkedNode);
        list.appendMany(nodes);
        const inserted = Array.from({ length: 512 }, createLinkedNode);
        const middle = 5_000;
        expect(list.find(middle)).toBe(nodes[middle]);
        for (const [node, key] of [[nodes[1], 'next'], [nodes.at(-2)!, 'prev']] as const) {
            Object.defineProperty(node, key, {
                get: () => { throw new Error('unexpected restart from a list end'); },
            });
        }
        for (const [i, node] of inserted.entries()) {
            const ref = list.find(middle + i)!;
            expect(ref).toBe(nodes[middle]);
            list.insertBefore(node, ref);
            expect(list.offset(node)).toBe(middle + i);
        }
        expect(list.find(middle + inserted.length)).toBe(nodes[middle]);
        for (let i = inserted.length - 1; i >= 0; i--) {
            expect(list.find(middle + i)).toBe(inserted[i]);
            list.remove(inserted[i]);
        }
        expect(list.find(middle)).toBe(nodes[middle]);
        expect(list.offset(nodes[middle - 1])).toBe(middle - 1);
        expect(list.length).toBe(nodes.length);
    });

    it('invalidates cached positions on insert, removal and moves between lists', () => {
        const list = new LinkedList<IMockNode>();
        const other = new LinkedList<IMockNode>();
        const expected = Array.from({ length: 70 }, createLinkedNode);
        list.append(...expected);
        const check = () => {
            expect(list.length).toBe(expected.length);
            for (const i of [36, 35, 37, 1, 0, 66, expected.length - 2, expected.length - 1, 28]) {
                expect(list.find(i)).toBe(expected[i]);
                expect(list.offset(expected[i])).toBe(i);
            }
        };
        check();
        const current = expected[28];
        list.remove(current);
        expected.splice(28, 1);
        other.append(current);
        expect(list.offset(current)).toBe(-1);
        expect(other.offset(current)).toBe(0);
        check();
        other.remove(current);
        list.insertBefore(current, expected[12]);
        expected.splice(12, 0, current);
        expect(list.offset(current)).toBe(12);
        check();
        const first = createLinkedNode();
        list.insertBefore(first, expected[0]);
        expected.unshift(first);
        check();
        expect(list.find(-1)).toBeNull();
        expect(list.find(expected.length)).toBeNull();
    });

    it('does not enumerate an entire document for a repeated caret lookup', () => {
        const list = new LinkedList<IMockNode>();
        const nodes = Array.from({ length: 10000 }, createLinkedNode);
        list.append(...nodes);
        const middle = nodes[5000];
        expect(list.offset(middle)).toBe(5000);
        Object.defineProperty(nodes[2], 'next', {
            get: () => { throw new Error('unexpected scan from the beginning'); },
        });
        expect(list.find(5000)).toBe(middle);
        expect(list.find(5001)).toBe(nodes[5001]);
        expect(list.offset(middle)).toBe(5000);
        expect(list.find(9998)).toBe(nodes[9998]);
    });

    it('preserves the original map order while a callback mutates the list', () => {
        const list = new LinkedList<IMockNode>();
        const nodes = Array.from({ length: 3 }, createLinkedNode);
        list.append(...nodes);
        expect(list.map((node, i) => {
            if (i === 0)
                list.remove(nodes[1]);
            return node.value;
        })).toEqual(nodes.map(node => node.value));
    });
});
