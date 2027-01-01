import type { Doc, JSONOp, JSONOpList } from 'ot-json1';
import type { MyRE } from '../myre';
import type { TState } from './types';
import * as json1 from 'ot-json1';
import { deepClone } from '../utils';
import { getTOC } from './getTOC';

import { MarkdownToState } from './markdownToState';
import StateToMarkdown from './stateToMarkdown';
import { previewTransaction } from './transactionPreview';

export function asDoc(state: readonly TState[] | TState): Doc {
    // eslint-disable-next-line no-restricted-syntax
    return state as unknown as Doc;
}

export function asState(doc: unknown): TState[] {
    return doc as TState[];
}

class JSONState {
    static invert(op: JSONOpList) {
        return json1.type.invert(op);
    }

    static compose(op1: JSONOpList, op2: JSONOpList) {
        return json1.type.compose(op1, op2);
    }

    static transform(
        op: JSONOpList,
        otherOp: JSONOpList,
        type: 'left' | 'right',
    ) {
        return json1.type.transform(op, otherOp, type);
    }

    private _state: TState[] = [];

    private _revision = 0;

    constructor(private _myRE: MyRE, stateOrMarkdown: TState[] | string) {
        this.setContent(stateOrMarkdown);
    }

    get revision() {
        return this._revision;
    }

    /** Read-only candidate: owns inserted values, shares untouched subtrees. */
    preview(op: JSONOp): readonly TState[] {
        if (op === null)
            return this._state;
        return previewTransaction(this._state, op) ?? asState(json1.type.apply(asDoc(this._state), deepClone(op)));
    }

    /** Apply a complete operation exactly as supplied, without editing rules or events. */
    apply(op: JSONOp) {
        if (op === null)
            return;
        this._state = asState(this.preview(op));
        this._revision += 1;
    }

    setContent(content: TState[] | string) {
        if (typeof content === 'object')
            this._setState(content);
        else
            this._setMarkdown(content);
        this._revision += 1;
    }

    private _setState(state: TState[]) {
        this._state = deepClone(state);
    }

    private _setMarkdown(markdown: string) {
        this._state = this.markdownToState(markdown);
    }

    markdownToState(markdown: string): TState[] {
        return new MarkdownToState(this._myRE.options).generate(markdown);
    }

    /**
     * Build an invertible replacement operation; null means no change.
     * Uses top-level replacements rather than moves; callers must rebuild the
     * block tree instead of applying it through the incremental DOM walker.
     */
    buildReplaceOp(content: TState[] | string, recordEquivalent = false): JSONOp {
        const prevState = this._state;
        const nextState
            = typeof content === 'string' ? this.markdownToState(content) : deepClone(content);

        // Each shared index stays in place and only the tail changes length.
        // Write a single operation in index order so composing each block
        // doesn't repeatedly traverse all preceding changes.
        const cursor = json1.type.writeCursor();
        for (let i = 0; i < nextState.length; i++) {
            if (i < prevState.length && JSON.stringify(prevState[i]) === JSON.stringify(nextState[i]))
                continue;
            cursor.descend(i);
            if (i < prevState.length)
                cursor.write('r', asDoc(prevState[i]));
            cursor.write('i', asDoc(nextState[i]));
            cursor.ascend();
        }

        // JSON1 removes from the original document in reverse index order.
        for (let i = nextState.length; i < prevState.length; i++)
            cursor.writeAtPath([i], 'r', true);

        const op = cursor.get();
        // Two source strings can parse identically. A host tracking these
        // strings by history position needs a real, invertible boundary.
        // Replace just one block rather than duplicating the whole document.
        if (op === null && recordEquivalent && nextState.length)
            return json1.replaceOp([0], true, asDoc(nextState[0]));
        return op;
    }

    /**
     * Complete logical state. Consumers must never mutate this tree.
     * @internal
     */
    get rawState(): readonly TState[] {
        return this._state;
    }

    getState(): TState[] {
        return deepClone(this._state);
    }

    getMarkdown() {
        // ExportMarkdown reads the committed tree and owns its mutable list metadata.
        // Public getState() still returns an independent deep copy.
        return this.getMarkdownFromState(this._state);
    }

    getTOC() {
        return getTOC(this._myRE);
    }

    // Serialize supplied state without changing the live document.
    getMarkdownFromState(state: TState[]): string {
        const mdGenerator = new StateToMarkdown({
            listIndentation: this._myRE.options.listIndentation,
            fancyLists: this._myRE.options.fancyLists,
            frontMatter: this._myRE.options.frontMatter,
        });

        return mdGenerator.generate(state);
    }
}

export default JSONState;
