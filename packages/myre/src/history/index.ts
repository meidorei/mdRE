import type { JSONOpList } from 'ot-json1';
import type { MyRE } from '../myre';
import type { TSelectionState } from '../selection/types';
import type { IJSONChangePayload } from '../state/changePayload';
import type { TState } from '../state/types';
import type { Nullable } from '../types';
import * as json1 from 'ot-json1';
import { copySelectionState, equalSelections } from '../selection/state';
import { asDoc } from '../state';
import { getPreviousDoc, getRecordSelection, isHistorySuppressed } from '../state/changePayload';
import { ChangeSource } from '../types';
import { deepClone } from '../utils';
import { historyInverse } from './inverse';

interface IOptions {
    delay: number;
    maxStack: number;
    userOnly: boolean;
}

interface IOperation {
    operation: JSONOpList;
    selection: Nullable<TSelectionState>;
    // Whole-document operations require a full tree rebuild; the incremental walker cannot apply them safely.
    rebuild?: boolean;
}

interface IStack {
    undo: IOperation[];
    redo: IOperation[];
}

interface ISerializableOperation {
    operation: JSONOpList;
    selection: Nullable<TSelectionState>;
    rebuild?: boolean;
}

export interface ISerializedHistory {
    stack: {
        undo: ISerializableOperation[];
        redo: ISerializableOperation[];
    };
    lastRecorded: number;
}

// A stack points to the current position, each entry to its destination.
// Positions can carry host-side WeakMap data across an in-memory tab switch
// without retaining dropped branches or changing the serialized history.
const positions = new WeakMap<IStack | IOperation, object>();

function copyPosition(from: IStack | IOperation, to: IStack | IOperation) {
    const position = positions.get(from);
    if (position)
        positions.set(to, position);
    else
        positions.delete(to);
}

enum HistoryAction {
    UNDO = 'undo',
    REDO = 'redo',
}

const DEFAULT_OPTIONS = {
    delay: 1000,
    maxStack: 100,
    userOnly: false,
};

export type TInputKind = 'insert' | 'delete';

export function classifyInputKind(inputType: string): Nullable<TInputKind> {
    if (inputType.startsWith('insert'))
        return 'insert';
    if (inputType.startsWith('delete'))
        return 'delete';
    return null;
}

// Word boundaries and insert/delete switches split groups even within the time delay.
export function shouldBreakUndoGroup(
    prevKind: Nullable<TInputKind>,
    kind: Nullable<TInputKind>,
    data: Nullable<string>,
): boolean {
    if (kind == null)
        return false;
    const isWordBoundary = kind === 'insert' && data != null && /\s/.test(data);
    const switchedKind = prevKind != null && prevKind !== kind;
    return isWordBoundary || switchedKind;
}

class History {
    private _lastRecorded: number = 0;
    private _lastInputKind: Nullable<TInputKind> = null;
    private _nextSelection: Nullable<TSelectionState> | undefined;
    private _lastSelection: Nullable<TSelectionState> = null;
    private _stack: IStack = {
        undo: [],
        redo: [],
    };

    private get _selection() {
        return this._myRE.editor.selection;
    }

    constructor(private _myRE: MyRE, private _options: IOptions = DEFAULT_OPTIONS) {
        this._listen();
    }

    private _listen() {
        this._myRE.eventCenter.on(
            'json-change',
            (payload: IJSONChangePayload) => {
                const { op, source } = payload;
                if (isHistorySuppressed(payload))
                    return;

                // IME edits can compose to the identity operation, leaving nothing to record (#4806).
                if (op == null)
                    return;

                if (!this._options.userOnly || source === ChangeSource.User)
                    this._record(op, getPreviousDoc(payload), getRecordSelection(payload));
                else
                    this._transform(op);
            },
        );
    }

    private _change(source: HistoryAction, dest: HistoryAction) {
        this._myRE.editor.transactions.assertStandalone();
        // Recording pending edits can clear redo; commit them before inspecting either stack.
        this._myRE.editor.transactions.flush();

        if (this._stack[source].length === 0)
            return;

        const entry = this._stack[source].at(-1)!;
        const { operation, selection, rebuild } = entry;
        // Both inverters read the old root and own their result. Cloning
        // every unaffected paragraph on each undo or redo is unnecessary.
        const state = this._myRE.editor.jsonState;
        const revision = state.revision;
        const inverseOperation = historyInverse(operation, state.rawState);

        const inverse = {
            operation: inverseOperation as JSONOpList,
            selection: this._selection.getSelectionState(),
            rebuild,
        };
        copyPosition(this._stack, inverse);
        this._stack[source].pop();
        this._stack[dest].push(inverse);
        copyPosition(entry, this._stack);

        const recorded = this._lastRecorded;
        this._lastRecorded = 0;
        try {
            this._myRE.editor.replayContents(operation, selection, rebuild);
        }
        catch (error) {
            // A listener can also throw after commit. Only rewind the stacks
            // if replay left the document and the destination untouched.
            if (state.revision === revision && this._stack[dest].at(-1) === inverse) {
                this._stack[dest].pop();
                this._stack[source].push(entry);
                copyPosition(inverse, this._stack);
                this._lastRecorded = recorded;
            }
            throw error;
        }

        this._lastSelection = this._selection.getSelectionState();
    }

    clear() {
        this._stack = {
            undo: [],
            redo: [],
        };
        this._nextSelection = undefined;
        this._lastSelection = null;
        this._lastRecorded = 0;
    }

    getPosition(): object {
        let position = positions.get(this._stack);
        if (!position) {
            position = Object.freeze({});
            positions.set(this._stack, position);
        }
        return position;
    }

    getHistory(): ISerializedHistory {
        return { stack: this._copyStack(this._stack), lastRecorded: this._lastRecorded };
    }

    setHistory(history: ISerializedHistory) {
        this._stack = this._copyStack(history.stack);
        this._lastRecorded = history.lastRecorded ?? 0;
        this._nextSelection = undefined;
        this._lastSelection = null;
    }

    private _copyStack(stack: IStack): IStack {
        const copy = {
            undo: stack.undo.map(op => this._copyOperation(op)),
            redo: stack.redo.map(op => this._copyOperation(op)),
        };
        copyPosition(stack, copy);
        return copy;
    }

    private _copyOperation(entry: IOperation): IOperation {
        const { operation, selection, rebuild } = entry;
        const copy: IOperation = {
            operation: deepClone(operation),
            selection: copySelectionState(selection ?? null),
        };
        if (rebuild)
            copy.rebuild = true;
        copyPosition(entry, copy);
        return copy;
    }

    // An explicit selection becomes the undo destination for the next recorded edit.
    cutoff(selection?: TSelectionState) {
        this._lastRecorded = 0;
        if (selection)
            this._nextSelection = copySelectionState(selection);
    }

    markInputBoundary(inputType: string, data: Nullable<string>): void {
        const kind = classifyInputKind(inputType);
        if (kind == null)
            return;
        if (shouldBreakUndoGroup(this._lastInputKind, kind, data))
            this.cutoff();
        this._lastInputKind = kind;
    }

    private _record(op: JSONOpList, doc: readonly TState[], before: Nullable<TSelectionState>) {
        if (op.length === 0)
            return;

        let selection = this._nextSelection !== undefined ? this._nextSelection : before;
        this._nextSelection = undefined;
        if (!equalSelections(selection ?? null, this._lastSelection ?? null))
            this._lastRecorded = 0;
        this._lastSelection = this._selection.getSelectionState();
        this._stack.redo = [];
        let undoOperation = historyInverse(op, doc);

        let destination: IOperation | IStack = this._stack;
        const timestamp = Date.now();
        if (
            this._lastRecorded + this._options.delay > timestamp
            && this._stack.undo.length > 0
        ) {
            destination = this._stack.undo.pop()!;
            selection = destination.selection;
            undoOperation = json1.type.compose(undoOperation, destination.operation);
        }
        else {
            this._lastRecorded = timestamp;
        }

        if (!undoOperation || undoOperation.length === 0) {
            copyPosition(destination, this._stack);
            return;
        }

        this._pushUndo({ operation: undoOperation, selection }, destination);
    }

    private _pushUndo(entry: IOperation, destination: IOperation | IStack) {
        copyPosition(destination, entry);
        positions.delete(this._stack);
        this._stack.undo.push(entry);
        if (this._stack.undo.length > this._options.maxStack)
            this._stack.undo.shift();
    }

    // Record a whole-document replacement as a standalone undo step and clear redo.
    // The caller must apply the forward operation separately; later edits start a new group.
    recordRebuild(op: JSONOpList, prevDoc: readonly TState[], selection: Nullable<TSelectionState>) {
        if (op.length === 0)
            return;

        const undoOperation = json1.type.invertWithDoc(op, asDoc(prevDoc));

        if (!undoOperation || undoOperation.length === 0)
            return;

        this._stack.redo = [];
        this._pushUndo({ operation: undoOperation, selection, rebuild: true }, this._stack);
        this._lastRecorded = 0;
    }

    canRedo() {
        return this._stack.redo.length > 0;
    }

    redo() {
        if (!this._myRE.canMutate)
            return;
        this._change(HistoryAction.REDO, HistoryAction.UNDO);
    }

    private _transform(op: JSONOpList) {
        positions.delete(this._stack);
        transformStack(this._stack.undo, op);
        transformStack(this._stack.redo, op);
    }

    canUndo() {
        return this._stack.undo.length > 0;
    }

    undo() {
        if (!this._myRE.canMutate)
            return;
        this._change(HistoryAction.UNDO, HistoryAction.REDO);
    }
}

function transformStack(stack: IOperation[], operation: JSONOpList) {
    let remoteOperation = operation;

    for (let i = stack.length - 1; i >= 0; i -= 1) {
        positions.delete(stack[i]);
        const { operation: oldOperation } = stack[i];
        stack[i] = Object.assign(stack[i], {
            operation: json1.type.transform(oldOperation, remoteOperation, 'left'),
        });
        remoteOperation = json1.type.transform(
            remoteOperation,
            oldOperation,
            'right',
        )!;
        if (stack[i].operation.length === 0)
            stack.splice(i, 1);
    }
}

export default History;
