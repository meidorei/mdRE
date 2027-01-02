import type { JSONOp, JSONOpComponent, JSONOpList } from 'ot-json1';
import type Content from '../block/base/content';
import type Format from '../block/base/format';
import type { MyRE } from '../myre';
import type { TSelectionState } from '../selection/types';
import type { TState } from '../state/types';
import type { Nullable } from '../types';
import type { ICompletedTransaction, ITransactionOptions } from './transactions';
import * as otText from 'ot-text-unicode';
import { fromEvent, merge } from 'rxjs';
import { registerBlocks } from '../block';
import { batchFoldVisibility } from '../block/folding';
import { ScrollPage } from '../block/scrollPage';
import Clipboard from '../clipboard';
import { CLASS_NAMES, isFirefox } from '../config';
import History from '../history';
import InlineEngine from '../inline';
import { Search } from '../search';
import Selection from '../selection';
import { selectionAfterBatch } from '../selection/batch';
import { findContentDOM } from '../selection/dom';
import { createTextSelectionState, resolveTextSelectionEndpoints } from '../selection/state';
import { SelectionType } from '../selection/types';
import JSONState from '../state';
import { createChangePayload } from '../state/changePayload';
import { paragraphTextEdits } from '../state/paragraphBatch';
import { isState, stateAtPath } from '../state/paths';
import { ChangeSource } from '../types';
import { deepClone, hasPick, isCompositionEndEvent, isHTMLElement } from '../utils';
import { getBlock } from '../utils/dom';
import logger from '../utils/logger';
import { isIndentShortcut, isTabKey } from '../utils/tab';
import { startCrossBlockComposition } from './crossBlockComposition';
import { attachDragDropImageHandlers } from './dragDropImage';
import { TextDrag } from './dragDropText';
import { attachLinkMouseHandlers } from './linkMouseEvents';
import { findParagraphReplacement } from './paragraphReplacement';
import { handleIndentShortcut, handleTabSelection, shouldHandleIndentation } from './tab';
import { EditTransactions } from './transactions';
import { previousDefinitionLabels } from './transactions/previousDefinitionLabels';

const debug = logger('editor:');

// The pick/drop walkers operate on live block-tree nodes (ScrollPage,
// Parent, Content). The tree's instance methods (queryBlock, find,
// insertBefore, etc.) are not all exposed on a single TS type, and
// ot-json1 op descents are dynamically shaped — so we type these as
// BlockNode (loose structural alias) inside the inner walkers and let
// the runtime branches do the actual narrowing.
type BlockNode = {
    queryBlock?: (path: (string | number)[]) => BlockNode | undefined;
    find?: (key: number | string) => BlockNode;
    remove?: (source: ChangeSource) => void;
    replaceWith?: (newBlock: BlockNode, source: ChangeSource) => void;
    insertBefore?: (newBlock: BlockNode, ref: BlockNode, source: ChangeSource) => void;
    append?: (newBlock: BlockNode, source: ChangeSource) => void;
    update?: (value?: unknown, source?: ChangeSource) => void;
    setLoose?: (loose: boolean) => void;
    setChecked?: (checked: boolean) => void;
    setSyntax?: (syntax: unknown) => void;
    path?: (string | number)[];
    blockName?: string;
    align?: string;
    _text?: string;
    text?: string;
    meta?: { lang?: string; type?: string };
    parent?: BlockNode;
} | undefined;

function descend(
    subDoc: BlockNode,
    descent: JSONOpList,
    stack: BlockNode[],
): { subDoc: BlockNode; i: number } {
    let i = 0;

    for (; i < descent.length; i++) {
        const d = descent[i];
        if (Array.isArray(d))
            break;
        if (typeof d === 'object')
            continue;
        stack.push(subDoc);
        // Its valid to descend into a null space - just we can't pick there.
        subDoc = subDoc == null ? undefined : subDoc.queryBlock?.([d]);
    }

    return { subDoc, i };
}

function restore(
    subDoc: BlockNode,
    descent: JSONOpList,
    stack: BlockNode[],
    i: number,
): BlockNode {
    // Then back again.
    for (--i; i >= 0; i--) {
        const d = descent[i];
        if (typeof d !== 'object') {
            const container = stack.pop();
            if (
                subDoc
                === (container == null ? undefined : container.queryBlock?.([d as string | number]))
            ) {
                subDoc = container;
            }
            else {
                if (subDoc === undefined) {
                    // TODO: handler typeof d === 'string'
                    if (typeof d === 'number')
                        container?.find?.(d)?.remove?.(ChangeSource.Api);
                    subDoc = container;
                }
                else {
                    if (typeof d === 'number')
                        container?.find?.(d)?.replaceWith?.(subDoc, ChangeSource.Api);
                    subDoc = container;
                }
            }
        }
        else if (!Array.isArray(d) && hasPick(d)) {
            subDoc = undefined;
        }
    }

    return subDoc;
}

// Phase 1: Pick. Returns updated subDocument.
function pick(subDoc: BlockNode, descent: JSONOpList): BlockNode {
    // Syntax isn't a live Block. An enclosing block can still be picked.
    const syntax = descent.indexOf('syntax');
    if (syntax >= 0)
        descent = descent.slice(0, syntax);
    const stack: BlockNode[] = [];

    const descended = descend(subDoc, descent, stack);
    subDoc = descended.subDoc;
    const i = descended.i;

    // Children. These need to be traversed in reverse order here.
    for (let j = descent.length - 1; j >= i; j--)
        subDoc = pick(subDoc, descent[j] as JSONOpList);

    return restore(subDoc, descent, stack, i);
}

function applySyntax(block: BlockNode, snapshot: readonly TState[], descent: JSONOpList) {
    // A heading's required underline can have its removal at the old
    // position and its insertion on the moved heading at another path.
    const field = descent.at(-1);
    if (descent.at(-2) === 'underline' && typeof field === 'object' && !Array.isArray(field)
        && field.r !== undefined && field.i === undefined) {
        return;
    }
    const state = block?.path ? stateAtPath(snapshot, block.path) : undefined;
    if (!block?.setSyntax || !state || typeof state !== 'object' || !('syntax' in state))
        throw new Error('Cannot project heading syntax onto this Block');
    block.setSyntax(deepClone(state.syntax));
}

function movedState(parent: BlockNode, key: string | number, snapshot: readonly TState[]) {
    const path = parent?.path;
    if (!path || typeof key !== 'number')
        throw new Error('Missing move destination');
    const at = path.length && path.at(-1) !== 'children' ? [...path, 'children', key] : [...path, key];
    const moved = stateAtPath(snapshot, at);
    if (!isState(moved))
        throw new Error('Missing moved block');
    return deepClone(moved);
}

function drop(root: BlockNode, descent: JSONOpList, myRE: MyRE, snapshot: readonly TState[]): BlockNode {
    let subDoc = root;
    let i = 0; // For reading
    let m = 0;
    const rootContainer: { root: BlockNode } = { root }; // This is an avoidable allocation.
    let container: BlockNode | { root: BlockNode } = rootContainer;
    let key: string | number = 'root'; // For writing

    function mut() {
        for (; m < i; m++) {
            const d = descent[m];
            if (typeof d === 'object')
                continue;
            if (key === 'root') {
                const wrap = container as { root: BlockNode };
                container = wrap.root;
            }
            else {
                container = (container as BlockNode)?.queryBlock?.([key]);
            }
            key = d as string | number;
        }
    }

    function applyInsert(comp: JSONOpComponent) {
        // Insert
        mut();
        const cur = container as BlockNode;
        const ref = cur?.find?.(key);
        if (typeof key === 'number') {
            const insertedState = comp.i as { name: string };
            const newBlock = ScrollPage.loadBlock(insertedState.name).create(myRE, insertedState) as BlockNode;
            if (cur && newBlock) {
                if (ref)
                    cur.insertBefore?.(newBlock, ref, ChangeSource.Api);
                else
                    cur.append?.(newBlock, ChangeSource.Api);
            }

            subDoc = newBlock;
        }
        else {
            switch (key) {
                case 'checked': {
                    if (typeof comp.i === 'boolean')
                        cur?.setChecked?.(comp.i);
                    break;
                }

                case 'loose': {
                    if (typeof comp.i === 'boolean')
                        cur?.setLoose?.(comp.i);
                    break;
                }

                case 'meta':
                    // Do nothing.
                    break;

                default:
                    debug.warn(`Unknown operation path ${key}`);
                    break;
            }
        }
    }

    function applyTextEdit(es: NonNullable<JSONOpComponent['es']>) {
        // Edit. Ok because its illegal to drop inside mixed region
        mut();
        const sd = subDoc!;
        if (sd.blockName === 'table.cell') {
            sd.align = otText.type.apply(sd.align ?? '', es) as string;
        }
        else if (sd.blockName === 'language-input') {
            sd._text = otText.type.apply(sd.text ?? '', es) as string;
            if (sd.parent?.meta)
                sd.parent.meta.lang = sd.text;
            sd.update?.();
        }
        else if (sd.blockName === 'code-block') {
            // Handle modify code block type.
            if (sd.meta)
                sd.meta.type = otText.type.apply(sd.meta.type ?? '', es) as string;
        }
        else {
            sd._text = otText.type.apply(sd.text ?? '', es) as string;
            sd.update?.();
        }
    }

    for (; i < descent.length; i++) {
        const d = descent[i];

        if (Array.isArray(d)) {
            const child = drop(subDoc, d, myRE, snapshot);
            if (child !== subDoc && child !== undefined) {
                mut();
                // It maybe never go into this if statement.
                if (key === 'root')
                    (container as { root: BlockNode }).root = child;
                else
                    (container as Record<string, BlockNode>)[key] = child;
                subDoc = child;
            }
        }
        else if (typeof d === 'object') {
            const comp = d as JSONOpComponent;
            if (comp.d !== undefined) {
                // A pick detached the old Block. Mount the final subtree once,
                // including any nested edits that follow this drop in JSON1.
                mut();
                applyInsert({ i: movedState(container as BlockNode, key, snapshot) });
                return rootContainer.root;
            }
            if (comp.i !== undefined)
                applyInsert(comp);

            if (comp.es)
                applyTextEdit(comp.es);
        }
        else if (d === 'syntax') {
            applySyntax(subDoc, snapshot, descent);
            return rootContainer.root;
        }
        else {
            subDoc = subDoc != null ? subDoc.queryBlock?.([d]) : undefined;
        }
    }

    return rootContainer.root;
}

export class Editor {
    jsonState: JSONState;
    transactions: EditTransactions;
    isUpdating = false;

    get isComposing() {
        return this._isComposing;
    }

    inlineEngine: InlineEngine;
    selection: Selection;
    searchModule: Search;
    clipboard: Clipboard;
    history: History;
    scrollPage: Nullable<ScrollPage> = null;
    textDrag: TextDrag | null = null;

    private _activeContentBlock: Nullable<Content> = null;
    private _documentGeneration = 0;
    private _inputSelection: Nullable<TSelectionState> | undefined;
    private _isComposing = false;
    private _compositionReplacement?: (text: string) => void;

    constructor(private _myRE: MyRE) {
        const state = _myRE.options.json || _myRE.options.markdown || '';

        this.jsonState = new JSONState(_myRE, state);
        this.transactions = new EditTransactions(
            this.jsonState,
            () => _myRE.options,
            transaction => this._commitTransaction(transaction),
            () => _myRE.runDocumentUpdate(() => this.scrollPage?.updateState(this.jsonState.getState())),
            (operation, options, preview, previous) => this._updateBlocks(
                operation,
                options.view ?? 'incremental',
                options.selection ?? null,
                preview,
                previous,
            ),
            () => this.selection.getSelectionState(),
        );
        this.inlineEngine = new InlineEngine(_myRE);
        this.selection = new Selection(_myRE);
        this.searchModule = new Search(_myRE);
        this.clipboard = Clipboard.create(_myRE);
        this.history = new History(_myRE);
    }

    /**
     * Whole-document replacements can retain live DOM nodes.
     * @internal
     */
    get documentGeneration(): number {
        return this._documentGeneration;
    }

    get activeContentBlock() {
        return this._activeContentBlock;
    }

    set activeContentBlock(block) {
        const { activeContentBlock: oldActiveContentBlock } = this;
        if (block !== oldActiveContentBlock) {
            this._activeContentBlock = block;
            if (oldActiveContentBlock)
                oldActiveContentBlock.blurHandler();

            if (block)
                block.focusHandler();
        }
    }

    init(options: { focus?: boolean } = {}) {
        registerBlocks();

        const myRE = this._myRE;
        const state = this.jsonState.getState();

        this.scrollPage = ScrollPage.create(myRE, state);

        this._dispatchEvents();
        // Hovering a rendered link wrapper dispatches `myre-link-tools` so the
        // staged popover lights up. Cleanup is handled by `myRE.destroy()` →
        // `detachAllDomEvents`.
        attachLinkMouseHandlers(myRE);
        // Dropping an image file or web-link image into the editor inserts it
        // as a new `![](src)` block. Cleanup is likewise handled by
        // `detachAllDomEvents`.
        attachDragDropImageHandlers(myRE);
        this.textDrag = new TextDrag(myRE);
        if (options.focus !== false)
            this.focus();
    }

    // A view change can discard the composing leaf without delivering
    // compositionend. Drop the native preedit and restore the original range.
    cancelCompositionReplacement() {
        const finish = this._compositionReplacement;
        if (!finish)
            return;
        this._inputSelection = undefined;
        this._isComposing = false;
        this._compositionReplacement = undefined;
        finish('');
        this.scrollPage?.ungroupIfDisabled();
    }

    private _handleCompositionReplacement(event: Event): boolean {
        if (!this._isComposing)
            return false;
        if (event.type === 'compositionstart') {
            const range = this.selection.getTextSelection();
            if (range && !range.isSelectionInSameBlock)
                this._compositionReplacement = startCrossBlockComposition(this.clipboard, range);
        }
        if (!this._compositionReplacement)
            return false;
        if (isCompositionEndEvent(event)) {
            const finish = this._compositionReplacement;
            this._compositionReplacement = undefined;
            finish(event.data);
        }
        return true;
    }

    private _dispatchEvents() {
        const { domNode } = this._myRE;

        // Native input moves the DOM caret before the input handler runs (#5258).
        this._myRE.eventCenter.attachDOMEvent(domNode, 'beforeinput', (event) => {
            // Browser rich-text commands must not mutate DOM outside the document model.
            if (event instanceof InputEvent && event.inputType.startsWith('format')) {
                event.preventDefault();
                return;
            }
            if (this._myRE.isReadOnly || this._isComposing)
                return;
            this.transactions.flush();
            this._inputSelection = this.selection.getSelectionState();
        }, true);

        const eventHandler = (event: Event) => {
            if (this._myRE.isReadOnly)
                return;
            if (!this._isContentEvent(event))
                return;
            if (this._handleCompositionReplacement(event))
                return;
            const previewTarget = this._getPreviewClickTarget(event);
            if (previewTarget) {
                this._handlePreviewClick(previewTarget, event);
                return;
            }
            const selectionResult = this.selection.getTextSelection();
            const anchorBlock = selectionResult?.anchor.block;
            const isSelectionInSameBlock = selectionResult?.isSelectionInSameBlock;
            // Fix issue that language input can not get focus when it's empty(Firefox only)
            if (
                event.type === 'click'
                && isFirefox
                && isHTMLElement(event.target)
                && event.target.textContent === ''
                && event.target.classList.contains(CLASS_NAMES.MU_LANGUAGE_INPUT)
            ) {
                (getBlock(event.target) as Content | undefined)?.setCursor(0, 0, true);
                return;
            }

            if (selectionResult && shouldHandleIndentation(event, selectionResult, this._isComposing)) {
                if (isIndentShortcut(event))
                    handleIndentShortcut(this._myRE, event, selectionResult);
                else
                    handleTabSelection(this._myRE, event, selectionResult);
                return;
            }

            if (!isSelectionInSameBlock || !anchorBlock) {
                this.activeContentBlock = null;
                if (event.type === 'keyup' && selectionResult) {
                    const { anchor, focus } = selectionResult;
                    this.selection.setSelection(createTextSelectionState(anchor, focus));
                }
                return;
            }

            this.activeContentBlock = anchorBlock;
            this._dispatchContentEvent(anchorBlock, event);
        };

        merge(
            fromEvent(domNode, 'click'),
            fromEvent(domNode, 'input'),
            fromEvent(domNode, 'keydown'),
            fromEvent(domNode, 'keyup'),
            fromEvent(domNode, 'compositionend'),
            fromEvent(domNode, 'compositionstart'),
        ).subscribe((event) => {
            if (event.type === 'compositionstart') {
                this._inputSelection = this.selection.getSelectionState();
                this._isComposing = true;
            }
            const consumesInput = event.type === 'input' || event.type === 'compositionend';
            const selection = consumesInput && this._inputSelection !== undefined
                ? this._inputSelection
                : this.selection.getSelectionState();
            try {
                this.transact(() => eventHandler(event), isTabKey(event) || isIndentShortcut(event), selection);
            }
            finally {
                if (event.type === 'compositionend') {
                    this._isComposing = false;
                    this._compositionReplacement = undefined;
                    this.scrollPage?.ungroupIfDisabled();
                }
                if (consumesInput && !this._isComposing) {
                    this._inputSelection = undefined;
                    this.selection.notify();
                }
            }
        });
    }

    private _isContentEvent(event: Event): boolean {
        return event.target === this._myRE.domNode
            || (event.target instanceof Node && !!findContentDOM(event.target));
    }

    private _dispatchContentEvent(block: Content, event: Event): void {
        switch (event.type) {
            case 'click':
                block.clickHandler(event);
                break;
            case 'input':
                block.inputHandler(event);
                break;
            case 'keydown':
                block.keydownHandler(event);
                break;
            case 'keyup':
                block.keyupHandler(event);
                break;
            case 'compositionend':
            case 'compositionstart':
                block.composeHandler(event);
                break;
        }
    }

    private _getPreviewClickTarget(event: Event): Element | null {
        if (event.type !== 'click' || !(event.target instanceof Element)
            || !event.target.closest(`.${CLASS_NAMES.MU_MATH_RENDER}, .${CLASS_NAMES.MU_RUBY_RENDER}`)) {
            return null;
        }
        return event.target;
    }

    private _handlePreviewClick(target: Element, event: Event): void {
        const block = getBlock(findContentDOM(target));
        if (block?.isContent()) {
            this.activeContentBlock = block;
            block.clickHandler(event);
        }
    }

    focus() {
        const { selection, scrollPage } = this;
        const { anchorBlock, anchorPath, anchor, focus } = selection;

        // Restore the user's last caret when it is still in the tree, so a
        // focus() triggered after a blur (e.g. the command palette) keeps
        // block-level commands operating on the block the user was editing
        // rather than the first block of the document.
        if (
            anchorBlock
            && anchor
            && focus
            && scrollPage?.queryBlock(anchorPath) === anchorBlock
        ) {
            anchorBlock.setCursor(anchor.offset, focus.offset, true);
            return;
        }

        // TODO: the cursor maybe passed by myRE options.cursor, and no need to find the first leaf block.
        const firstLeafBlock = scrollPage?.firstContentInDescendant();

        if (firstLeafBlock == null)
            return;

        const cursor = {
            path: firstLeafBlock.path,
            block: firstLeafBlock,
            anchor: {
                offset: 0,
            },
            focus: {
                offset: 0,
            },
        };

        const needUpdated
            = firstLeafBlock.blockName === 'paragraph.content'
                && (firstLeafBlock as Format).checkNeedRender(cursor);

        firstLeafBlock.setCursor(0, 0, needUpdated);
    }

    transact<T>(command: () => T, isolated = false, recordSelection?: Nullable<TSelectionState>): T {
        this.transactions.flush();
        const selection = recordSelection !== undefined ? recordSelection : this.selection.getSelectionState();
        try {
            const result = this.transactions.run(command, isolated, selection);
            this.selection.notify();
            return result;
        }
        catch (error) {
            if (selection)
                this._restoreSelection(selection);
            else
                this.selection.clear();
            throw error;
        }
    }

    updateContents(operation: JSONOp, selection: Nullable<TSelectionState>, source: ChangeSource) {
        if (!this._myRE.canMutate)
            return;
        return this.transactions.apply(operation, { selection, source });
    }

    replayContents(operation: JSONOp, selection: Nullable<TSelectionState>, rebuild = false) {
        if (!this._myRE.canMutate)
            return;
        const focused = document.activeElement;
        try {
            return this.transactions.apply(operation, {
                selection,
                history: 'ignore',
                replay: true,
                view: rebuild ? 'rebuild' : 'incremental',
            });
        }
        finally {
            if (focused instanceof HTMLElement && focused !== document.body && focused.isConnected
                && !this._myRE.domNode.contains(focused)) {
                focused.focus({ preventScroll: true });
            }
        }
    }

    private _commitTransaction(transaction: ICompletedTransaction) {
        const { operation, blockOperation, view, selection, source, history, recordSelection, replay } = transaction;
        const before = this.jsonState.rawState;
        if (history === 'separate' && operation !== null)
            this.history.recordRebuild(operation, before, recordSelection !== undefined ? recordSelection : selection);

        this.isUpdating = true;
        try {
            const commit = () => {
                this.jsonState.apply(operation);
                if (view === 'rebuild')
                    this._documentGeneration++;
                this._updateBlocks(blockOperation, view, selection, this.jsonState.rawState, before, replay);
                if (view !== 'rebuild' && this.scrollPage) {
                    const labels = previousDefinitionLabels(before, operation);
                    if (labels?.size) {
                        const current = this.selection.getSelectionState();
                        for (const label of labels.keys())
                            this.scrollPage.updateRefLinkAndImage(label);
                        this._restoreSelection(current);
                    }
                }
                if (replay && !selection)
                    this.selection.clear();
                debug.log(JSON.stringify(operation));
                this._myRE.eventCenter.emit(
                    'json-change',
                    createChangePayload(
                        operation,
                        source,
                        before,
                        this.jsonState.rawState,
                        history === 'merge' || history === 'isolated',
                        recordSelection ?? null,
                    ),
                );
            };
            if (history === 'isolated') {
                this.history.cutoff(recordSelection ?? undefined);
                try {
                    commit();
                }
                finally {
                    this.history.cutoff();
                }
            }
            else {
                commit();
            }
        }
        finally {
            this.isUpdating = false;
        }
        this.selection.notify(operation !== null);
    }

    // Text follows the native range. Image and table selections cache
    // a path, which becomes stale when siblings shift under an API edit.
    private _projectBlockSelection(operation: JSONOp, previous?: readonly TState[]) {
        if (!previous || !operation || !Array.isArray(operation.at(-1))
            || !this.selection.type || this.selection.type === SelectionType.TEXT) {
            return;
        }
        const current = this.selection.getSelectionState();
        if (!current)
            return;
        const projected = selectionAfterBatch(current, previous, operation);
        return projected === current ? undefined : projected;
    }

    private _updateBlocks(
        operation: JSONOp,
        view: ICompletedTransaction['view'],
        selection: Nullable<TSelectionState>,
        state: readonly TState[],
        previous?: readonly TState[],
        replay = false,
    ) {
        if (view === 'rebuild') {
            const copy = deepClone(state) as TState[];
            if (!this._replaceSingleParagraph(copy, selection))
                this.scrollPage!.updateState(copy);
            this._restoreSelection(selection);
            return;
        }
        // A live paste can have a final cursor even when the list was
        // already loose and no additional block operation was needed.
        if (!operation && (view !== 'mutated' || !selection))
            return;
        const projected = !replay && view === 'incremental' && !selection
            ? this._projectBlockSelection(operation, previous)
            : undefined;
        const destination = projected ?? selection;
        try {
            if (operation) {
                batchFoldVisibility(this.scrollPage!, () => {
                    if (replay && previous && this._replayParagraphText(previous, state, operation))
                        return;
                    const snapshot = pick(this.scrollPage as BlockNode, operation);
                    drop(snapshot, operation, this._myRE, state);
                });
            }
            this._restoreSelection(destination);
        }
        catch (error) {
            // A completed snapshot also recovers a provisional Block update;
            // neither path may publish a half-applied tree.
            debug.error(`updateContents incremental apply failed; rebuilding from state: ${String(error)}`);
            this.scrollPage!.updateState(deepClone(state) as TState[]);
            this._restoreSelection(destination);
        }
        if (projected === null)
            this.selection.clear();
    }

    // Independent text edits cannot move a block. Replay the committed
    // strings without applying the Unicode operations a second time.
    private _replayParagraphText(previous: readonly TState[], state: readonly TState[], operation: JSONOpList): boolean {
        const edits = paragraphTextEdits(previous, operation);
        if (!edits)
            return false;
        for (const { index } of edits) {
            const content = this.scrollPage!.queryBlock([index, 'text']);
            const next = state[index];
            if (!content?.isContent() || content.blockName !== 'paragraph.content' || next?.name !== 'paragraph')
                throw new Error('Missing paragraph during text replay');
            content.syncCommittedText(next.text);
        }
        return true;
    }

    // Source mode often changes only one paragraph. In-place rendering avoids
    // invalidating sibling styles across the rest of a long document.
    private _replaceSingleParagraph(state: TState[], selection: Nullable<TSelectionState>): boolean {
        if (!this.isUpdating || this._isComposing || this._myRE.isReadOnly || !this.inlineEngine.canReusePlainText)
            return false;

        const replacement = findParagraphReplacement(this.scrollPage!, state, selection);
        if (!replacement)
            return false;
        this._myRE.ui.hideAllFloatTools();
        replacement.target.syncCommittedText(replacement.text);
        return true;
    }

    private _restoreSelection(selection: Nullable<TSelectionState>) {
        if (!selection)
            return;
        const endpoints = resolveTextSelectionEndpoints(this._myRE, selection);
        if (endpoints) {
            const { anchor, focus } = endpoints;
            const sameBlock = anchor.block === focus.block;
            this.activeContentBlock = sameBlock ? anchor.block : null;
            // Rebuilt blocks hide source syntax; expose the saved endpoints before mapping them to DOM nodes.
            anchor.block.update({ block: anchor.block, anchor, focus: sameBlock ? focus : anchor });
            if (!sameBlock)
                focus.block.update({ block: focus.block, anchor: focus, focus });
        }
        const restored = this.selection.setSelection(selection);
        if (!restored)
            this.scrollPage?.firstContentInDescendant()?.setCursor(0, 0, true);
    }

    /**
     * Apply a whole-document boundary to JSONState and render its completed
     * snapshot. Only a single plain paragraph edit can retain sibling blocks.
     * Arbitrary replacements and their inverses still bypass pick/drop.
     */
    rebuildContents(operation: JSONOp, selection: Nullable<TSelectionState>, source: ChangeSource, options: ITransactionOptions = {}) {
        if (!this._myRE.canMutate)
            return;
        return this.transactions.apply(operation, { ...options, selection, source, view: 'rebuild' });
    }

    setContent(content: TState[] | string, autoFocus = false) {
        this.textDrag?.cancel(false);
        this.transactions.assertStandalone();
        this._documentGeneration++;
        this.transactions.cancel();
        this.selection.cancel();
        this.isUpdating = true;
        try {
            // The host may already have switched the resource directory.
            // The old tree is about to be discarded. Blurring its active
            // block would repaint inline images against the incoming path.
            this._activeContentBlock = null;
            this.selection.clear();
            this._inputSelection = undefined;
            this._isComposing = false;
            this._compositionReplacement = undefined;
            this.jsonState.setContent(content);
            this.scrollPage!.updateState(this.jsonState.getState());
            this.history.clear();
            this.searchModule.reset();
            if (autoFocus)
                this.focus();
        }
        finally {
            this.isUpdating = false;
        }
        this.selection.notify(true);
    }
}
