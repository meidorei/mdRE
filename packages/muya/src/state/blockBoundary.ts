import type { IHtmlBlockBoundary } from '../utils/marked/htmlBlockBoundary';
import type { IBulletListState, IOrderListState, ITaskListState, TState } from './types';
import { indentationWidth } from '../utils/indentation';
import { definitionBeforeText } from '../utils/marked/extensions/referenceDefinitionTabs';
import { getHtmlBlockBoundary, interruptsListText } from '../utils/marked/htmlBlockBoundary';
import { isAnyListState } from './types';

export type TBlockSeparation = 'adjacent' | 'blank-line' | 'two-blank-lines' | 'quote-end' | 'rewrite-required';

export interface IBlockBoundaryContext {
    tightListItem: boolean;
}

// These spellings end their block without consuming the next line.
const SELF_TERMINATING_BLOCKS = new Set<TState['name']>([
    'atx-heading',
    'setext-heading',
    'thematic-break',
    'code-block',
    'math-block',
    'diagram',
]);

type TNestedList = IBulletListState | IOrderListState | ITaskListState;

function singleLine(item: TState[]): boolean {
    if (item.length !== 1)
        return false;
    const child = item[0];
    if (isAnyListState(child))
        return child.children.length === 1 && singleLine(child.children[0].children);
    if (child.name === 'block-quote')
        return child.meta?.style !== 'fenced' && singleLine(child.children);
    if (child.name === 'paragraph' || child.name === 'html-block'
        || child.name === 'thematic-break' || child.name === 'atx-heading') {
        return !/^[ \t]|\n/.test(child.text);
    }
    return false;
}

// In a tight item a blank line before a sibling paragraph would loosen the
// list, but plain text would lazily continue the last child. Marked ends that
// continuation after a single line with four spaces following its marker.
function canPadLastMarker(list: TNestedList): boolean {
    if (list.name === 'task-list' || (list.name === 'order-list'
        && ((list.meta.style ?? 'decimal') !== 'decimal' || list.meta.delimiter === '()'))) {
        return false;
    }
    const children = list.children.at(-1)?.children;
    return !!children && singleLine(children);
}

function closedBlock(last: TState | undefined): boolean {
    if (last && isAnyListState(last))
        return closedBlock(last.children.at(-1)?.children.at(-1));
    return last?.name === 'atx-heading' || last?.name === 'thematic-break'
        || last?.name === 'code-block';
}

function siblingText(next: TState) {
    switch (next.name) {
        case 'paragraph':
        case 'atx-heading':
        case 'setext-heading':
        case 'html-block':
        case 'thematic-break':
            return next.text;
        case 'code-block':
            return next.meta.type === 'indented' ? next.text : undefined;
    }
}

// If the following block keeps leading spaces, a narrower last marker may
// put it back inside the child list. Only the boundary item needs padding.
export function wideMarkerItem(list: TNestedList, next: TState | undefined, tight: boolean) {
    const last = list.children.at(-1);
    const first = last?.children[0];
    // A checkbox counts as content even when its editable paragraph is empty.
    if (!last || !next || !first || (last.name === 'list-item' && first.name === 'paragraph' && !first.text))
        return;
    // A blank line does not end a list if the next line is indented to
    // its content column. This applies to top-level siblings too.
    const text = siblingText(next);
    if (text === undefined)
        return;
    const code = next.name === 'code-block';
    const pad = tight && (next.name === 'paragraph' || next.name === 'html-block') && canPadLastMarker(list);
    if (!pad && !code && !/^[ \t]{2}/.test(text))
        return;
    const leading = indentationWidth(/^[ \t]*/.exec(text)![0]);
    return { item: last, pad, minimum: leading + (code ? 5 : 1) };
}

// A nested item can end in a lazy continuation. Indenting the final
// line to the child's column lets Marked absorb a following sibling.
export function listContinuation(list: TNestedList, next?: TState): string | undefined {
    if (next?.name !== 'paragraph' && next?.name !== 'footnote')
        return;
    let last = list.children.at(-1)?.children.at(-1);
    while (last?.name === 'block-quote' || (last && isAnyListState(last))) {
        last = last.name === 'block-quote' ? last.children.at(-1) : last.children.at(-1)?.children.at(-1);
    }
    if (last?.name !== 'paragraph' && last?.name !== 'html-block')
        return;
    const start = last.text.lastIndexOf('\n') + 1;
    if (start && /^\S/.test(last.text.slice(start)))
        return last.text.slice(start);
}

function beforeIndentedCode(previous: TState, code: string) {
    if (previous.name === 'paragraph')
        return definitionBeforeText(previous.text, `    ${code}`);
    if (isAnyListState(previous))
        return canPadLastMarker(previous);
    if (previous.name === 'block-quote') {
        const last = previous.children.at(-1);
        return last?.name === 'paragraph' && !last.text;
    }
    return false;
}

/**
 * Choose a separator without changing block meaning. A blank line can change
 * list tightness, and cannot separate two indented code blocks at all.
 */
export class BlockBoundaryResolver {
    private _htmlBoundaries = new Map<string, IHtmlBlockBoundary>();

    reset() {
        this._htmlBoundaries.clear();
    }

    resolve(previous: TState, next: TState, context: IBlockBoundaryContext): TBlockSeparation {
        // After only one blank line a four-space block continues the note.
        if (previous.name === 'footnote' && next.name === 'code-block' && next.meta.type === 'indented')
            return 'two-blank-lines';

        if (previous.name === 'code-block' && previous.meta.type === 'indented'
            && next.name === 'code-block' && next.meta.type === 'indented') {
            return 'rewrite-required';
        }

        if (!context.tightListItem || next.name === 'github-alert')
            return 'blank-line';

        if (SELF_TERMINATING_BLOCKS.has(previous.name))
            return 'adjacent';

        if (this._canAdjoin(previous, next))
            return 'adjacent';
        if (previous.name === 'block-quote' && !previous.meta && next.name === 'paragraph')
            return 'quote-end';
        return 'blank-line';
    }

    private _canAdjoin(previous: TState, next: TState): boolean {
        // A footnote definition can start a new sibling in a tight item.
        if (next.name === 'footnote' && (previous.name === 'paragraph' || previous.name === 'footnote'
            || isAnyListState(previous) || previous.name === 'block-quote')) {
            return true;
        }

        if (previous.name === 'html-block')
            return this._htmlBoundary(previous.text).endsWithoutBlankLine;

        if (next.name === 'code-block' && next.meta.type === 'indented')
            return beforeIndentedCode(previous, next.text);

        if (previous.name === 'paragraph') {
            // A literal CR ends the paragraph before a dash rule, so the
            // dashes cannot become a Setext underline. A blank loosens the list.
            if (next.name === 'thematic-break' && previous.text.endsWith('\r'))
                return true;
            if ((next.name === 'paragraph' || next.name === 'thematic-break')
                && definitionBeforeText(previous.text, next.text)) {
                return true;
            }
            return this._interruptsParagraph(next);
        }

        if (isAnyListState(previous))
            return this._endsList(previous, next);

        return previous.name === 'block-quote' && this._endsQuote(previous.children.at(-1), next);
    }

    // An interrupting marker at the parent item's content column ends
    // a nested list without loosening the enclosing list.
    private _endsList(previous: TNestedList, next: TState): boolean {
        const last = previous.children.at(-1)?.children.at(-1);
        const closed = closedBlock(last) || (last?.name === 'paragraph' && !last.text);
        if (next.name === 'html-block')
            return closed || canPadLastMarker(previous) || this._interruptsParagraph(next, false);
        if (next.name === 'setext-heading')
            return closed;
        if (next.name !== 'paragraph')
            return this._interruptsParagraph(next, false);
        return closed || canPadLastMarker(previous) || !!listContinuation(previous, next)
            || (last?.name === 'paragraph' && /\n {4}[^\n]*$/.test(last.text));
    }

    private _endsQuote(last: TState | undefined, next: TState): boolean {
        // Plain text can lazily continue a quoted paragraph but not an empty
        // quote, a heading or a closed fence.
        if (next.name === 'paragraph' || next.name === 'html-block' || next.name === 'setext-heading') {
            if (last?.name === 'block-quote')
                return this._endsQuote(last.children.at(-1), next);
            return closedBlock(last) || last?.name === 'html-block' || (last?.name === 'paragraph' && !last.text)
                || (next.name === 'html-block' && this._interruptsParagraph(next, false));
        }
        return next.name !== 'block-quote' && this._interruptsParagraph(next, false);
    }

    private _interruptsParagraph(next: TState, insideItem = true): boolean {
        switch (next.name) {
            case 'atx-heading':
            case 'block-quote':
            case 'diagram':
                return true;

            case 'math-block':
            case 'setext-heading':
            case 'table':
                // List items are tokenized one line at a time. These blocks
                // can interrupt the item's text, but not a lazy quote line.
                return insideItem;

            case 'code-block':
                return next.meta.type === 'fenced';

            case 'thematic-break':
                // Directly below paragraph text, contiguous dashes are a
                // Setext underline instead of the intended thematic break.
                return !insideItem || !/^ {0,3}-+[ \t]*$/.test(next.text);

            case 'html-block':
                return this._htmlBoundary(next.text).interruptsParagraph
                    || (insideItem && interruptsListText(next.text));

            default:
                return false;
        }
    }

    private _htmlBoundary(html: string): IHtmlBlockBoundary {
        let boundary = this._htmlBoundaries.get(html);
        if (!boundary) {
            boundary = getHtmlBlockBoundary(html);
            this._htmlBoundaries.set(html, boundary);
        }
        return boundary;
    }
}
