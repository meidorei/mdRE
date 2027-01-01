import type { Nullable } from '../../../types';
import type { ILinkedNode } from './linkedNode';

export class LinkedList<T extends ILinkedNode> {
    head: Nullable<T> = null;

    tail: Nullable<T> = null;

    length: number = 0;

    // Caret and section-boundary lookups usually ask for nearby siblings.
    // Keep the last position only while its index is known.
    private _last?: { node: T; index: number };

    * iterator(curNode = this.head, length = this.length) {
        let count = 0;

        while (count < length && curNode) {
            yield curNode;
            count++;
            curNode = curNode.next as T;
        }
    }

    append(...nodes: T[]) {
        this.appendMany(nodes);
    }

    appendMany(nodes: readonly T[]) {
        for (const node of nodes)
            this.insertBefore(node);
    }

    contains(node: T) {
        return this.offset(node) !== -1;
    }

    insertBefore(node: T, refNode: T | null = null) {
        if (!node)
            return;
        // A run of inserts looks up the same right-hand sibling at each
        // successive index. Appends leave every existing index untouched.
        if (refNode && this._last) {
            if (this._last.node === refNode)
                this._last.index++;
            else
                this._last = undefined;
        }
        node.next = refNode;
        if (refNode !== null) {
            node.prev = refNode.prev;
            if (refNode.prev != null)
                refNode.prev.next = node;

            refNode.prev = node;
            if (this.head === refNode)
                this.head = node;
        }
        else if (this.tail != null) {
            this.tail.next = node;
            node.prev = this.tail;
            this.tail = node;
        }
        else {
            node.prev = null;
            this.head = this.tail = node;
        }
        this.length += 1;
    }

    offset(node: T) {
        if (!node)
            return -1;
        if (node === this.head)
            return 0;
        if (node === this.tail)
            return this.length - 1;

        const last = this._last;
        if (last?.node === node)
            return last.index;
        if (last) {
            // Heading snapshots alternate between each heading and its tail.
            // Restarting at the head for each non-adjacent tail is quadratic.
            let next = last.node.next;
            let prev = last.node.prev;
            for (let distance = 1; distance < this.length && (next || prev); distance++) {
                if (next === node || prev === node) {
                    const index = last.index + (next === node ? distance : -distance);
                    this._last = { node, index };
                    return index;
                }
                next = next?.next ?? null;
                prev = prev?.prev ?? null;
            }
            return -1;
        }

        let current = this.head;
        for (let index = 0; current && index < this.length; ++index) {
            if (current === node) {
                this._last = { node, index };
                return index;
            }
            current = current.next as Nullable<T>;
        }
        return -1;
    }

    remove(node: T) {
        if (!this.contains(node))
            return;
        // JSON1 removes siblings in reverse order. The previous sibling
        // survives at its original index, ready for the next lookup.
        if (this._last?.node === node && node.prev) {
            this._last.node = node.prev as T;
            this._last.index--;
        }
        else {
            this._last = undefined;
        }
        if (node.prev)
            node.prev.next = node.next;

        if (node.next)
            node.next.prev = node.prev;

        if (this.head === node)
            this.head = node.next as T;

        if (this.tail === node)
            this.tail = node.prev as T;

        this.length -= 1;
    }

    find(index: number) {
        if (!Number.isInteger(index) || index < 0 || index >= this.length)
            return null;
        if (index === 0)
            return this.head;
        if (index === this.length - 1)
            return this.tail;

        let i = index < this.length / 2 ? 0 : this.length - 1;
        let node = i === 0 ? this.head : this.tail;
        if (this._last && Math.abs(this._last.index - index) < Math.abs(i - index)) {
            i = this._last.index;
            node = this._last.node;
        }
        for (; node && i !== index; i += i < index ? 1 : -1)
            node = (i < index ? node.next : node.prev) as Nullable<T>;
        if (node)
            this._last = { node, index };
        return node;
    }

    forEach(callback: (cur: T, i: number) => void) {
        return [...this.iterator()].forEach(callback);
    }

    forEachAt(
        index: number,
        length: number = this.length,
        callback: (cur: T, i: number) => void,
    ) {
        const curNode = this.find(index);

        return [...this.iterator(curNode, length)].forEach((node, i) => {
            callback(node, i + index);
        });
    }

    map<M>(callback: (cur: T, i: number) => M): M[] {
        // Snapshot the membership first: callbacks may move or remove nodes.
        return [...this.iterator()].map((node, index) => callback(node, index));
    }

    reduce<M>(callback: (memo: M, cur: T, i: number) => M, memo: M): M {
        return [...this.iterator()].reduce(callback, memo);
    }
}
