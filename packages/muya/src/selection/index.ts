import type Format from '../block/base/format';
import type Table from '../block/gfm/table';
import type TableBodyCell from '../block/gfm/table/cell';
import type { Muya } from '../muya';
import type { IImageInfo } from '../utils/image';
import type {
    IImageSelection,
    IResolvedTextSelection,
    ITableRectSelection,
    ITableRectSelectionState,
    ITextSelection,
    ITextSelectionState,
    TSelection,
    TSelectionCoords,
    TSelectionState,
} from './types';
import { CLASS_NAMES } from '../config';
import { INLINE_FEATURE_KEYS } from '../inline/parser/features';
import { getImageInfo } from '../utils/image';
import { buildAffiliation, buildSelectionAffiliation, endpointBlockInfo } from './affiliation';
import { getCursorCoords, getCursorYOffset, getSelectionStart } from './cursorCoords';
import { getOffsetOfParagraph } from './dom';
import ImageSelection from './ImageSelection';
import {
    comparePaths,
    contentPath,
    copySelectionState,
    createTextSelectionState,
    isLegalOffset,
    isSelectionState,
    resolveContent,
    resolveTextSelectionEndpoints,
} from './state';
import TableRectSelection from './TableRectSelection';
import TextSelection from './TextSelection';
import { SelectionDirection, SelectionType } from './types';

interface ITextNotification {
    readonly block: Format;
    readonly source: string;
    readonly key: string;
}

class Selection {
    static getCursorYOffset = getCursorYOffset;
    static getCursorCoords = getCursorCoords;
    static getSelectionStart = getSelectionStart;

    private _text: TextSelection;
    private _image: ImageSelection;
    private _table: TableRectSelection;
    private _state: TSelectionState | null = null;
    private _setting = false;
    private _frame: number | null = null;
    private _docChanged = false;
    private _lastPublished = '';
    private _lastText: ITextNotification | null = null;

    constructor(private _muya: Muya) {
        this._text = new TextSelection(_muya, this);
        this._image = new ImageSelection(_muya, this);
        this._image.attach();
        this._table = TableRectSelection.create(_muya);
        _muya.eventCenter.attachDOMEvent(document, 'selectionchange', () => this.syncTextSelection());
        _muya.eventCenter.attachDOMEvent(document, 'mouseup', () => this.flush());
    }

    get type(): SelectionType | null {
        return this._state?.kind ?? null;
    }

    get table(): TableRectSelection {
        return this._table;
    }

    get image() {
        return this.getImageSelection()?.context ?? null;
    }

    get anchorBlock() {
        return this._text.anchorBlock;
    }

    get focusBlock() {
        return this._text.focusBlock;
    }

    get anchorPath() {
        return this._text.anchorPath;
    }

    get focusPath() {
        return this._text.focusPath;
    }

    get anchor() {
        return this._text.anchor;
    }

    get focus() {
        return this._text.focus;
    }

    get isSelectionInSameBlock() {
        return this._text.isSelectionInSameBlock;
    }

    private _readNative(): IResolvedTextSelection | null {
        const focused = this._muya.domNode.ownerDocument.activeElement;
        const inputFocused = focused?.tagName === 'INPUT' || focused?.tagName === 'TEXTAREA';
        // Switching external inputs can collapse the DOM range without moving the editor selection.
        if (!this._muya.isReadOnly && inputFocused && !this._muya.domNode.contains(focused))
            return null;
        const live = this._text.getSelection();
        if (!live)
            return null;
        const { anchor, focus } = live;
        return this._muya.isBlockInDocument(anchor.block)
            && (anchor.block === focus.block || this._muya.isBlockInDocument(focus.block))
            ? live
            : null;
    }

    private _cacheText(live: IResolvedTextSelection) {
        const { anchor, focus } = live;
        // Native reads refresh the public state; block handlers still need the
        // previously applied endpoints when updating inline presentation.
        this._state = createTextSelectionState(anchor, focus);
        if (this._text.anchor && this._text.focus)
            return;

        this._text.anchor = {
            offset: anchor.offset,
        };
        this._text.focus = {
            offset: focus.offset,
        };
        this._text.anchorBlock = anchor.block;
        this._text.focusBlock = focus.block;
        this._text.anchorPath = [...anchor.path];
        this._text.focusPath = [...focus.path];
    }

    private _syncNativeText(): boolean {
        if (this._state && this._state.kind !== SelectionType.TEXT)
            return false;
        const live = this._readNative();
        if (live && !this._setting)
            this._cacheText(live);
        return !!live;
    }

    getSelectionState(): TSelectionState | null {
        if (!this._setting)
            this._syncNativeText();
        return copySelectionState(this._state);
    }

    getSelection(): TSelection | null {
        return this._captureSelection()?.resolve() ?? null;
    }

    getTextSelection(): IResolvedTextSelection | null {
        const state = this.getSelectionState();
        // Native input can move the range ahead of the model's offsets.
        return state?.kind === SelectionType.TEXT ? this._textEndpoints(state, false) : null;
    }

    getImageSelection(): IImageSelection | null {
        // Inline rendering asks this for every block. A native text range
        // cannot create an image selection. Avoid measuring its client rects.
        if (this.type !== SelectionType.IMAGE)
            return null;
        const state = this.getSelectionState();
        return state?.kind === SelectionType.IMAGE ? this._resolveImage(state) : null;
    }

    setSelection(state: TSelectionState | null): boolean {
        if (state !== null && !isSelectionState(state))
            return false;
        // Validate the new endpoints before changing anything. Geometry and
        // formatting are read from the applied range when notify() flushes.
        const text = state?.kind === SelectionType.TEXT ? resolveTextSelectionEndpoints(this._muya, state) : null;
        const selection = state && state.kind !== SelectionType.TEXT ? this._resolveNonText(state) : null;
        if (state && !selection && !text)
            return false;
        this._setting = true;
        try {
            this._state = copySelectionState(state);
            this._image.clear();
            this._table.clear();
            if (text) {
                const { anchor, focus } = text;
                this._muya.editor.activeContentBlock = anchor.block === focus.block ? anchor.block : null;
                this._text.setSelection(anchor, focus);
            }
            else {
                this._muya.editor.activeContentBlock = null;
                this._text.collapse();
                if (selection?.kind === SelectionType.IMAGE)
                    this._image.setSelection(this._resolveImage(selection) ?? selection);
                else if (selection?.kind === SelectionType.TABLE)
                    this._table.setSelection(selection);
            }
        }
        finally {
            this._setting = false;
        }
        this.notify();
        return true;
    }

    clear() {
        this.setSelection(null);
    }

    clearImage() {
        if (this.type === SelectionType.IMAGE)
            this.clear();
    }

    selectImage(data: IImageInfo & { block: Format }): void {
        const { block, token } = data;
        const { range, raw } = token;
        // Re-clicking a selected image must reopen tools hidden by scrolling.
        this._lastPublished = '';
        this._lastText = null;
        this.setSelection({
            kind: SelectionType.IMAGE,
            path: contentPath(block),
            range,
            raw,
        });
    }

    syncTextSelection() {
        // Root focus can plant a caret while the table owns the visible selection.
        if (this._setting || this._table.hasSelection || this.type === SelectionType.IMAGE)
            return;
        const live = this._readNative();
        if (!live)
            return;
        this._setting = true;
        try {
            this._cacheText(live);
            this._image.clear();
        }
        finally {
            this._setting = false;
        }
        this.notify(false, true);
    }

    syncTableSelection(state: ITableRectSelectionState | null) {
        if (this._setting || (!state && this.type !== SelectionType.TABLE))
            return;
        this._setting = true;
        try {
            this._state = copySelectionState(state);
            if (state) {
                this._text.collapse();
                this._image.clear();
            }
        }
        finally {
            this._setting = false;
        }
        this.notify(false, true);
    }

    private get _canNotify(): boolean {
        const { transactions, isUpdating, isComposing } = this._muya.editor;
        return !this._setting && !transactions.isActive && !isUpdating && !isComposing;
    }

    notify(docChanged = false, deferred = false) {
        this._docChanged ||= docChanged;
        if (!this._canNotify)
            return;
        if (deferred) {
            this._frame ??= requestAnimationFrame(() => {
                this._frame = null;
                this.flush();
            });
        }
        else {
            this.flush();
        }
    }

    flush() {
        if (!this._canNotify)
            return;
        if (this._frame !== null)
            cancelAnimationFrame(this._frame);
        this._frame = null;
        const snapshot = this._captureSelection();
        if (!snapshot && this._state) {
            this._setting = true;
            try {
                this._state = null;
                this._image.clear();
                this._table.clear();
                this._muya.editor.activeContentBlock = null;
                this._text.collapse();
            }
            finally {
                this._setting = false;
            }
        }
        // getFormatsInRange parses the whole paragraph. Compare immutable
        // inputs, never reuse tokens that were handed to an event listener.
        let current: ITextNotification | null = null;
        if (snapshot?.block) {
            current = {
                block: snapshot.block,
                source: snapshot.block.text,
                key: JSON.stringify([
                    snapshot.state,
                    this._muya.editor.jsonState.revision,
                    INLINE_FEATURE_KEYS.map(key => this._muya.options[key]),
                ]),
            };
        }
        if (!this._docChanged && this._isDuplicateText(current))
            return;
        const formats = snapshot?.readFormats() ?? [];
        const signature = JSON.stringify([snapshot?.state ?? null, formats.map(({ type, raw }) => [type, raw])]);
        const changed = this._docChanged || signature !== this._lastPublished;
        const selection = changed ? snapshot?.resolve(formats) ?? null : null;
        this._lastText = current;
        if (!changed)
            return;
        const docChanged = this._docChanged;
        this._docChanged = false;
        this._lastPublished = signature;
        this._muya.eventCenter.emit('selection-change', {
            selection,
            docChanged,
        });
    }

    cancel() {
        if (this._frame !== null)
            cancelAnimationFrame(this._frame);
        this._frame = null;
        this._docChanged = false;
        this._lastPublished = '';
        this._lastText = null;
    }

    private _isDuplicateText(current: ITextNotification | null): boolean {
        const last = this._lastText;
        return !!current && !!last && current.block === last.block
            && current.source === last.source && current.key === last.key;
    }

    private _resolveNonText(state: Exclude<TSelectionState, ITextSelectionState>) {
        return state.kind === SelectionType.IMAGE ? this._resolveImage(state) : this._resolveTable(state);
    }

    private _textEndpoints(
        state: ITextSelectionState,
        validateOffsets: boolean,
    ): IResolvedTextSelection | null {
        const endpoints = resolveTextSelectionEndpoints(this._muya, state, { validateOffsets });
        if (!endpoints)
            return null;
        const { anchor, focus } = endpoints;
        const { block: anchorBlock, path: anchorPath, offset: anchorOffset } = anchor;
        const { block: focusBlock, path: focusPath, offset: focusOffset } = focus;
        const isSelectionInSameBlock = anchorBlock === focusBlock;
        const isCollapsed = isSelectionInSameBlock && anchorOffset === focusOffset;
        const order = isSelectionInSameBlock
            ? anchorOffset - focusOffset
            : comparePaths(anchorPath, focusPath);
        let direction = SelectionDirection.NONE;
        if (!isCollapsed)
            direction = order < 0 ? SelectionDirection.FORWARD : SelectionDirection.BACKWARD;
        return { anchor, focus, isCollapsed, isSelectionInSameBlock, direction };
    }

    // Read and validate the native endpoints once. Defer parsing and layout
    // until a query or a changed notification needs the full context.
    private _captureSelection() {
        const native = this._syncNativeText();
        const state = copySelectionState(this._state);
        if (!state)
            return null;
        if (state.kind !== SelectionType.TEXT) {
            const selection = this._resolveNonText(state);
            return selection && { state, block: null, readFormats: () => [], resolve: () => selection };
        }
        const text = this._textEndpoints(state, true);
        if (!text)
            return null;
        const { anchor, focus, direction, isSelectionInSameBlock } = text;
        const format = anchor.block as Format;
        const block = isSelectionInSameBlock && typeof format.getFormatsInRange === 'function' ? format : null;
        const readFormats = () => block?.getFormatsInRange({
            ...text,
            start: direction === SelectionDirection.BACKWARD ? focus : anchor,
            end: direction === SelectionDirection.BACKWARD ? anchor : focus,
        }).formats ?? [];
        return { state, block, readFormats, resolve: (formats = readFormats()) => this._resolveText(state, text, native, formats) };
    }

    private _resolveText(
        state: ITextSelectionState,
        text: IResolvedTextSelection,
        native: boolean,
        formats: ITextSelection['context']['formats'],
    ): ITextSelection {
        const { anchor: { block: anchorBlock }, focus: { block: focusBlock }, isCollapsed, isSelectionInSameBlock, direction } = text;
        const cursorCoords = native ? getCursorCoords(direction === SelectionDirection.FORWARD) : null;
        const range = native ? document.getSelection()?.getRangeAt(0) : null;
        return {
            ...state,
            context: {
                anchorBlock,
                focusBlock,
                anchorBlockInfo: endpointBlockInfo(anchorBlock)!,
                focusBlockInfo: endpointBlockInfo(focusBlock)!,
                isCollapsed,
                isSelectionInSameBlock,
                direction,
                formats,
                affiliation: buildSelectionAffiliation(anchorBlock, focusBlock),
                cursorCoords,
                selectionCoords: range?.getBoundingClientRect?.() ?? cursorCoords,
            },
        };
    }

    private _resolveImage(
        state: Extract<TSelectionState, { kind: SelectionType.IMAGE }>,
    ): IImageSelection | null {
        const { path, range, raw } = state;
        const block = resolveContent(this._muya, path) as Format | null;
        if (!block?.domNode || range.start >= range.end
            || !isLegalOffset(block.text, range.start)
            || !isLegalOffset(block.text, range.end)
            || block.text.slice(range.start, range.end) !== raw) {
            return null;
        }
        const wrappers = block.domNode.querySelectorAll<HTMLElement>(`.${CLASS_NAMES.MU_INLINE_IMAGE}`);
        const wrapper = [...wrappers].find(node =>
            node.dataset.raw === raw && getOffsetOfParagraph(node, block.domNode!) === range.start,
        );
        if (!wrapper)
            return null;
        const imageInfo = getImageInfo(wrapper);
        const domNode = wrapper.querySelector<HTMLElement>(`.${CLASS_NAMES.MU_IMAGE_CONTAINER}`);
        return {
            ...state,
            context: {
                block,
                imageInfo,
                domNode,
                affiliation: buildAffiliation(block),
                cursorCoords: null,
                selectionCoords: (domNode ?? wrapper).getBoundingClientRect(),
            },
        };
    }

    private _resolveTable(state: ITableRectSelectionState): ITableRectSelection | null {
        const { tablePath, anchor, focus } = state;
        const { row: anchorRow, column: anchorColumn } = anchor;
        const { row: focusRow, column: focusColumn } = focus;
        const block = this._muya.editor.scrollPage?.queryBlock([...tablePath]);
        if (block?.blockName !== 'table')
            return null;
        const table = block as Table;
        const coordinates = [anchorRow, anchorColumn, focusRow, focusColumn];
        if (!coordinates.every(Number.isInteger))
            return null;
        const anchorCell = table.cellAt(anchorRow, anchorColumn);
        const focusCell = table.cellAt(focusRow, focusColumn);
        if (!anchorCell || !focusCell)
            return null;
        const anchorRect = anchorCell.domNode?.getBoundingClientRect();
        const focusRect = focusCell.domNode?.getBoundingClientRect();
        let selectionCoords: TSelectionCoords | null = null;
        if (anchorRect && focusRect) {
            const left = Math.min(anchorRect.left, focusRect.left);
            const top = Math.min(anchorRect.top, focusRect.top);
            const right = Math.max(anchorRect.right, focusRect.right);
            const bottom = Math.max(anchorRect.bottom, focusRect.bottom);
            selectionCoords = {
                x: left,
                y: top,
                left,
                top,
                right,
                bottom,
                width: right - left,
                height: bottom - top,
            };
        }
        return {
            ...state,
            context: {
                table,
                anchorCell,
                focusCell,
                range: {
                    startRow: Math.min(anchorRow, focusRow),
                    endRow: Math.max(anchorRow, focusRow),
                    startColumn: Math.min(anchorColumn, focusColumn),
                    endColumn: Math.max(anchorColumn, focusColumn),
                },
                affiliation: buildSelectionAffiliation(anchorCell.firstContentInDescendant(), focusCell.firstContentInDescendant()),
                cursorCoords: null,
                selectionCoords,
            },
        };
    }

    getSelectedText(): string {
        const state = this.getSelectionState();
        if (state?.kind === SelectionType.TEXT)
            return this._text.getSelectedText(this._textEndpoints(state, true));
        const selection = state?.kind === SelectionType.TABLE ? this._resolveTable(state) : null;
        if (selection) {
            const { table, range } = selection.context;
            const { startRow, endRow, startColumn, endColumn } = range;
            const rows: string[] = [];
            for (let row = startRow; row <= endRow; row++) {
                const cells: string[] = [];
                for (let column = startColumn; column <= endColumn; column++)
                    cells.push(table.cellAt(row, column)?.firstContentInDescendant()?.text ?? '');
                rows.push(cells.join('\t'));
            }
            return rows.join('\n');
        }
        return '';
    }

    selectAll(): void {
        if (this.type === SelectionType.IMAGE)
            this.clear();
        if (this._muya.isReadOnly) {
            this._table.clear();
            this._text.selectAllContent();
            this.syncTextSelection();
            this.flush();
            return;
        }

        const tableSelection = this._table;

        if (tableSelection.hasSelection) {
            if (tableSelection.isWholeTableSelected()) {
                tableSelection.clear();
                this._text.selectAllContent();
            }
            else {
                tableSelection.selectWholeTable();
            }
            return;
        }

        // The live caret may have moved since the last cached menu selection.
        const live = this.getTextSelection();
        const anchorBlock = live ? live.anchor.block : this._text.anchorBlock;
        const focusBlock = live ? live.focus.block : this._text.focusBlock;
        const anchorOffset = live ? live.anchor.offset : this._text.anchor?.offset;
        const focusOffset = live ? live.focus.offset : this._text.focus?.offset;

        // Undo may detach the cached block without restoring a caret (#5387).
        if (anchorBlock?.outMostBlock && anchorBlock === focusBlock && anchorOffset != null && focusOffset != null) {
            if (anchorBlock.blockName === 'table.cell.content') {
                const cellBlock = anchorBlock.closestBlock('table.cell') as TableBodyCell | null;
                if (cellBlock) {
                    tableSelection.selectSingleCell(cellBlock);
                    return;
                }
            }

            if (Math.abs(focusOffset - anchorOffset) < anchorBlock.text.length) {
                const path = anchorBlock.path;
                this._text.setSelection(
                    { offset: 0, block: anchorBlock, path },
                    { offset: anchorBlock.text.length, block: anchorBlock, path },
                );
                return;
            }
        }

        this._text.selectAllContent();
    }
}

export function getCursorReference() {
    const rect = getCursorCoords();
    return rect
        ? {
                getBoundingClientRect: () => rect,
                clientWidth: rect.width,
                clientHeight: rect.height,
            }
        : null;
}

export default Selection;
