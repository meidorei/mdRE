import type { TBlockSeparation } from './blockBoundary';
import type {
    IAtxHeadingState,
    IBlockQuoteState,
    IBulletListState,
    ICodeBlockState,
    IDiagramState,
    IFootnoteBlockState,
    IFrontmatterState,
    IGithubAlertState,
    IHtmlBlockState,
    IListItemState,
    IMathBlockState,
    IOrderListState,
    ISetextHeadingState,
    ITableState,
    ITaskListItemState,
    ITaskListState,
    TState,
} from './types';
import { deepClone } from '../utils';
import { githubAlertMarker } from '../utils/githubAlerts';
import { indentationWidth, indentToTabStop, indentWithTabs, removeIndent } from '../utils/indentation';
import { continuesList, formatListMarker, minSpacesAfterMarker, parseListMarker } from '../utils/listMarker';
import logger from '../utils/logger';
import { definitionBeforeText } from '../utils/marked/extensions/referenceDefinitionTabs';
import { rustFenceWidth } from '../utils/rustText';
import stringWidth from '../utils/stringWidth';
import { BlockBoundaryResolver, listContinuation, wideMarkerItem } from './blockBoundary';
import { isAnyListState, isAtxHeadingState, isSetextHeadingState } from './types';

const debug = logger('export markdown: ');

function startsIndented(state: TState | undefined): boolean {
    if (!state)
        return false;
    return (state.name === 'paragraph' || isAtxHeadingState(state) || isSetextHeadingState(state)) && /^[ \t]/.test(state.text);
}

function widenMarker(indent: string, marker: string, first: TState, pad: boolean, minimum: number) {
    // Spaces after a marker introducing indented code belong to the code.
    // When the marker must stand alone we can only move the marker itself.
    if ((pad || minimum > marker.length) && !startsIndented(first)
        && !(first.name === 'code-block' && first.meta.type === 'indented')) {
        marker = `${marker.trimEnd()}    `;
    }
    if (minimum > marker.length)
        indent += ' '.repeat(Math.min(3, minimum - marker.length));
    return { indent, marker };
}

type TList = IBulletListState | IOrderListState | ITaskListState;
type TListMeta = TList['meta'];

interface IListContext {
    meta: TListMeta;
    wideItem: ReturnType<typeof wideMarkerItem>;
    lazyEnd?: TState;
}

interface IWrittenList {
    name: (IBulletListState | IOrderListState | ITaskListState)['name'];
    meta: TListMeta;
    endsOnLazyLine: boolean;
    endsOnEmptyItem: boolean;
}

function wouldMergeAdjacentLists(previous: TListMeta, meta: TListMeta): boolean {
    if ('delimiter' in previous && 'delimiter' in meta) {
        return continuesList(
            { style: previous.style ?? 'decimal', delimiter: previous.delimiter },
            { value: meta.start, style: meta.style ?? 'decimal', delimiter: meta.delimiter },
            meta.sourceMarkers?.[0],
        );
    }

    return 'marker' in previous && 'marker' in meta && previous.marker === meta.marker;
}

// A quoted list may end at a lazy continuation. Adding an explicit "> "
// there can join two lists or pull a deeply indented sibling into the last
// item. Keep the continuation at the same column inside the outer quote.
function quotedListTail(text: string, container: string, item: IListItemState | ITaskListItemState): string {
    const last = text.lastIndexOf('\n', text.length - 2) + 1;
    if (!last || !text.startsWith(container, last))
        return text;
    const line = text.slice(last + container.length);
    if (!line.trim())
        return text;
    // The outer quote must see a lazy line even if the item also ends
    // in a nested quote. Keep its indentation, including literal spaces.
    const nested = item.children.at(-1)?.name === 'block-quote';
    const continuation = nested ? line.replace(/^([ \t]+)> /, '$1') : line;
    return text.slice(0, last).replace(/> \n$/, '>\n') + container.slice(0, -2) + continuation;
}

function listContext(state: TList, meta: TListMeta, indent: string, next: TState | undefined, tight: boolean): IListContext {
    const lazyEnd = indent.endsWith('> ') && next && isAnyListState(next)
        && (next.name === state.name || ('start' in meta && 'start' in next.meta
            && meta.start + state.children.length !== next.meta.start))
        && wouldMergeAdjacentLists(meta, next.meta)
        ? state.children.at(-1)
        : undefined;
    return { meta, wideItem: wideMarkerItem(state, next, tight), lazyEnd };
}

function needsLazyEnd(context: IListContext, item: TState, column: number): boolean {
    if (context.lazyEnd === item)
        return true;
    const { wideItem } = context;
    return wideItem?.item === item && wideItem.minimum > column;
}

function endsOnEmptyItem(list: TList): boolean {
    const item = list.children.at(-1);
    return item?.name === 'list-item' && item.children.length === 1
        && item.children[0].name === 'paragraph' && !item.children[0].text;
}

// Check the emitted first line. A nested marker, paragraph, indented
// code or horizontal rule can combine with the bullet to form a rule.
function joinsRule(marker: string, text: string): boolean {
    if (marker[0] === '-')
        return /^(?:[ \t]*-){2,}[ \t]*(?:\n|$)/.test(text);
    return marker[0] === '*' && /^(?:[ \t]*\*){2,}[ \t]*(?:\n|$)/.test(text);
}

function joinItem(
    item: IListItemState | ITaskListItemState,
    marker: string,
    content: string,
    layout: { indent: string; newIndent: string; container: string; contentColumn: number },
): string {
    const { indent, newIndent, container, contentColumn } = layout;
    const first = item.children[0];
    const task = item.name === 'task-list-item';
    // Joining indented text to a marker consumes its leading spaces. An
    // isolated checkbox also needs the newline preceding its underline.
    const taskUnderline = task && first.name === 'atx-heading' && /^ {0,3}(?:=+|-+)[ \t]*$/.test(first.text);
    const text = content.startsWith(newIndent)
        ? content.slice(newIndent.length)
        : removeIndent(content.slice(container.length), contentColumn, indentationWidth(container));
    // A tab stop can still put the child marker past the parent's content
    // column. Keep it on its own line so later siblings stay in the item.
    const nested = item.children.length > 1 && isAnyListState(first) && /^[ \t]/.test(text);
    if (startsIndented(first) || taskUnderline || (!task && (nested || joinsRule(marker, text))))
        return `${indent}${task ? marker : marker.trimEnd()}\n${content}`;

    // An opening pipe would count the checkbox as an extra table column.
    const header = task && first.name === 'table' && text.startsWith('| ');
    return `${indent}${marker}${header ? text.slice(2) : text}`;
}

function endList(text: string, indent: string, continuation: string | undefined): string {
    if (!continuation || !text.endsWith(`${continuation}\n`))
        return text;
    const start = text.lastIndexOf('\n', text.length - 2) + 1;
    return start ? `${text.slice(0, start)}${indent}${continuation}\n` : text;
}

function escapeText(str: string) {
    return str.replace(/(?<!\\)\|/g, '\\|');
}

// Most blocks are at the document root. Preserve their text without
// allocating a line array for every paragraph on each editor change.
function indentLines(text: string, indent: string): string {
    return indent ? indent + text.split('\n').join(`\n${indent}`) : text;
}

function htmlText(text: string): string {
    // Import trims the space after an unfinished block tag. Without
    // the separator a later closing tag may become part of this block.
    const suffix = /^<\/?[a-z][\w-]*$/i.test(text) ? ' ' : '';
    return text + suffix;
}

function isQuotedDelimiter(line: string): boolean {
    if (/^ {0,3}(?:=+|--?)[ \t]*$/.test(line))
        return true;
    if (!/^ {0,3}[|:-]/.test(line) || !/[:|]/.test(line) || !line.includes('-'))
        return false;
    return line.trim().replace(/^\||\|$/g, '').split('|').every(cell => /^:?-+:?$/.test(cell.trim()));
}

// An unprefixed line can complete what would otherwise be a Setext
// underline, a GFM table delimiter or a link reference definition.
function indentParagraph(text: string, indent: string): string {
    if (!indent.endsWith('> ') || !text.includes('\n'))
        return indentLines(text, indent);
    const outer = indent.slice(0, -2);
    const lines = text.split('\n');
    const html = /^ {0,3}<(?:script|pre|style|textarea)$/i.test(lines[0]);
    const math = lines[0] === '$$' && lines.at(-1) === '$$';
    const definition = lines.length > 2 && /\]:[ \t]*$/.test(lines[0])
        && definitionBeforeText(`${lines[0]}\n${lines[1]}`, lines[2]);
    return lines.map((line, i) => {
        const lazy = (i === 1 && (definition || html || math)) || (i > 0 && isQuotedDelimiter(line));
        return (lazy ? outer : indent) + line;
    }).join('\n');
}

// A leading rule and Setext heading can resemble YAML. Any later
// closing delimiter followed by a blank line could swallow the body too.
function closesHeader(state: TState | undefined): boolean {
    return (state?.name === 'paragraph' && state.text.endsWith('---'))
        || (state?.name === 'thematic-break' && state.text === '---')
        || (state?.name === 'setext-heading' && state.syntax.underline === '---');
}

// An empty item or a non-1 decimal marker can interrupt the alert
// label when the next line looks like a Setext underline. A separator
// before that dash would turn the list marker into paragraph text.
// The dash may be inside the item or immediately after the list.
function keepAlertListStart(body: string, prefix: string): string {
    const next = body.indexOf('\n') + 1;
    if (!next)
        return body;

    // Joining an empty marker to its first child can also move the
    // underline onto the marker line. Keep the space after the delimiter.
    const joined = /^(\d[.)] ) *(-+[ \t]*)$/.exec(body.slice(prefix.length, next - 1));
    if (joined) {
        const [, marker, dash] = joined;
        return `${prefix}${marker}\n${prefix}${' '.repeat(marker.length)}${dash}${body.slice(next - 1)}`;
    }

    const afterBlank = body.indexOf('\n', next) + 1;
    if (!afterBlank || body.slice(next, afterBlank).trimEnd() !== prefix.trimEnd() || !body.startsWith(prefix, afterBlank))
        return body;
    const tail = body.slice(afterBlank + prefix.length);
    const dash = /^([ \t]*)-+[ \t]*(?=\n|$)/.exec(tail);
    if (!dash)
        return body;
    // Setext underlines allow at most three spaces after the quote.
    const padding = /^ {0,3}$/.test(dash[1]) ? dash[1] : '   ';
    return `${body.slice(0, next)}${prefix}${padding}${tail.slice(dash[1].length)}`;
}

// If a blank would change the preceding marker, return the exact
// indent for the adjacent line. An empty indent is meaningful here.
function adjacentIndent(previous: TState | undefined, state: TState, indent: string, header: boolean, index: number) {
    if (header && index >= 2 && closesHeader(previous))
        return indent;
    // Only a CR following a list needs a lazy line. Elsewhere it
    // belongs to this quote, including when it is the last block.
    if (state.name === 'paragraph' && state.text === '\r' && previous !== undefined && isAnyListState(previous))
        return indent.endsWith('> ') ? indent.slice(0, -2) : indent;
}

function looksLikeHeader(states: TState[]) {
    return states[0]?.name === 'thematic-break' && closesHeader(states[0])
        && states.some((block, i) => i > 0 && closesHeader(block));
}

// Marked trims Unicode whitespace from a list's last item. In a tight
// parent it remains a separate text token immediately after the marker.
function trailingMarkerSpace(list: IBulletListState | IOrderListState | ITaskListState, next?: TState): string {
    if (next?.name !== 'paragraph' || !/^[ \t][^\S\r\n]+$/.test(next.text) || !/[^ \t]/.test(next.text))
        return '';
    const children = list.children.at(-1)?.children;
    return children?.length === 1 && children[0].name === 'paragraph' && !children[0].text ? next.text : '';
}

// Root text blocks always have a blank line between them. A mixed document
// with lists, metadata or special boundaries still uses the full writer.
function rootText(states: TState[]): string | undefined {
    if (states.length < 2 || looksLikeHeader(states))
        return;
    const parts: string[] = [];
    for (const block of states) {
        if (block.name !== 'paragraph' && block.name !== 'atx-heading'
            && block.name !== 'thematic-break' && block.name !== 'html-block') {
            return;
        }
        parts.push(block.name === 'html-block' ? htmlText(block.text) : block.text);
    }
    return `${parts.join('\n\n')}\n`;
}

function fencedBlock(text: string, indent: string, fence: string, info: string) {
    return `${indent}${fence}${info}\n${indentLines(text, indent)}\n${indent}${fence}\n`;
}

export interface IExportMarkdownOptions {
    listIndentation?: number | string;
    fancyLists?: boolean;
    frontMatter?: boolean;
}

export default class ExportMarkdown {
    private _blockBoundary = new BlockBoundaryResolver();

    // Open list metadata stack; innermost settings control nested item serialization.
    private _listType: IListContext[];

    private _listIndentation: string;
    private _listIndentationCount: number;
    private _fancyLists: boolean;
    private _frontMatter: boolean;

    constructor(
        {
            listIndentation,
            fancyLists = false,
            frontMatter = true,
        }: IExportMarkdownOptions = {
            listIndentation: 1,
        },
    ) {
        this._listType = []; // 'ul' or 'ol'
        this._fancyLists = fancyLists;
        this._frontMatter = frontMatter;

        this._listIndentation = 'number';
        if (listIndentation === 'tab') {
            this._listIndentation = 'tab';
            this._listIndentationCount = 4;
        }
        else if (listIndentation === 'dfm') {
            this._listIndentation = 'dfm';
            this._listIndentationCount = 4;
        }
        else if (typeof listIndentation === 'number') {
            this._listIndentationCount = Math.min(Math.max(listIndentation, 1), 4);
        }
        else {
            this._listIndentationCount = 1;
        }
    }

    generate(states: TState[]) {
        this._blockBoundary.reset();
        const text = rootText(states) ?? this._convertStatesToMarkdown(states);
        // A final whitespace-only continuation becomes a discarded blank
        // line if it gains another line ending.
        const last = states.at(-1);
        return last?.name === 'paragraph' && /\n[ \t]+$/.test(last.text) ? text.slice(0, -1) : text;
    }

    private _convertStatesToMarkdown(
        states: TState[],
        indent = '',
        listIndent = '',
        isTightItem = false,
    ): string {
        const result: string[] = [];
        const guardHeader = this._frontMatter && !indent && looksLikeHeader(states);
        // helper for CommonMark 264
        let previousList: IWrittenList | undefined;
        let previousState: TState | undefined;

        for (let i = 0; i < states.length; i++) {
            let state = states[i];
            const joined = adjacentIndent(previousState, state, indent, guardHeader, i);
            const adjacent = joined !== undefined;
            if (isAnyListState(state)) {
                const trailing = isTightItem ? trailingMarkerSpace(state, states[i + 1]) : '';
                const needsParagraphSeparator = !trailing && this._listNeedsParagraphSeparator(state, previousState, isTightItem);
                // A leading nested marker shares the parent marker's line.
                // Extra spaces there would move the parent's content column
                // past the lines of its following blocks.
                const padding = i === 0 && states.length > 1 ? '' : listIndent;
                previousList = this._serializeListBlock(state, result, indent, padding, {
                    previousList,
                    needsParagraphSeparator,
                    next: states[i + 1],
                    isTightItem: isTightItem || adjacent,
                });
                if (trailing) {
                    const last = result.length - 1;
                    result[last] = `${result[last].trimEnd()}${trailing}\n`;
                    state = states[++i];
                    previousList = undefined;
                }
                previousState = state;
                continue;
            }
            previousList = undefined;
            if (state.name === 'list-item' || state.name === 'task-list-item') {
                this._serializeListItemBlock(state, result, indent, listIndent, previousState === undefined);
            }
            else {
                const prepared = this._prepareBlockBoundary(state, previousState, isTightItem);
                state = prepared.state;
                this._serializeSimpleBlock(state, result, joined ?? indent, adjacent ? 'adjacent' : prepared.separation);
            }

            previousState = state;
        }

        const text = result.join('');
        // At EOF a single LF is sufficient to close front matter.
        return guardHeader && closesHeader(previousState) ? text.slice(0, -1) : text;
    }

    private _prepareBlockBoundary(state: TState, previous: TState | undefined, tightListItem: boolean) {
        let separation: TBlockSeparation = previous
            ? this._blockBoundary.resolve(previous, state, { tightListItem })
            : 'adjacent';
        if (separation === 'rewrite-required' && state.name === 'code-block') {
            // Blank lines remain part of indented code. Fence the next
            // block on output to keep two code blocks without mutating state.
            state = { ...state, meta: { ...state.meta, type: 'fenced' } };
            separation = tightListItem ? 'adjacent' : 'blank-line';
        }
        return { state, separation };
    }

    private _serializeSimpleBlock(
        state: TState,
        result: string[],
        indent: string,
        separation: TBlockSeparation,
    ) {
        if (separation === 'quote-end')
            result.push(`${indent}>\n`);
        else if (state.name !== 'frontmatter' && separation !== 'adjacent')
            this._insertLineBreak(result, indent);
        if (separation === 'two-blank-lines')
            this._insertLineBreak(result, indent);

        switch (state.name) {
            case 'frontmatter':
                result.push(this._serializeFrontMatter(state));
                break;

            case 'paragraph':
                result.push(indentParagraph(state.text, indent), '\n');
                break;

            case 'thematic-break':
                result.push(indentLines(state.text, indent), '\n');
                break;

            case 'atx-heading':
                result.push(this._serializeAtxHeading(state, indent));
                break;

            case 'setext-heading':
                result.push(this._serializeSetextHeading(state, indent));
                break;

            case 'code-block':
                result.push(this._serializeCodeBlock(state, indent));
                break;

            case 'html-block':
                result.push(this._serializeHtmlBlock(state, indent));
                break;

            case 'math-block':
                result.push(this._serializeMathBlock(state, indent));
                break;

            case 'diagram':
                result.push(this._serializeDiagramBlock(state, indent));
                break;

            case 'github-alert':
                result.push(this._serializeAlert(state, indent));
                break;

            case 'block-quote':
                result.push(this._serializeBlockquote(state, indent));
                break;

            case 'table':
                result.push(this._serializeTable(state, indent));
                break;

            case 'footnote':
                result.push(this._serializeFootnote(state, indent));
                break;

            default: {
                debug.warn(
                    'convertStatesToMarkdown: Unknown state type:',
                    state.name,
                );
                break;
            }
        }
    }

    private _separateLists(
        result: string[],
        indent: string,
        previousList: IWrittenList | undefined,
        state: TList,
        meta: TListMeta,
        blankBefore: boolean,
    ) {
        const wouldMergeLists = previousList !== undefined && wouldMergeAdjacentLists(previousList.meta, meta);

        // Adjacent tight lists with the same marker are one markdown list (the
        // parser splits it where items switch between plain and task), so a
        // blank line would only make that list loose on the next parse.
        const insertNewLine = previousList
            ? wouldMergeLists && (previousList.meta.loose || meta.loose)
            : blankBefore;

        const needsListSeparator = this._fancyLists && wouldMergeLists
            && previousList?.name === state.name && !previousList.endsOnLazyLine && 'delimiter' in meta;
        // Blank lines cannot preserve independent lists whose markers would merge
        // on reparse. See https://pandoc.org/MANUAL.html#ending-a-list.
        if (needsListSeparator) {
            this._insertLineBreak(result, indent);
            result.push(`${indent}<!-- -->\n`);
        }

        // After an empty marker two blank lines end the list instead of
        // adding another item to the same list.
        if (wouldMergeLists && previousList?.endsOnEmptyItem && previousList.name === state.name && !needsListSeparator) {
            this._insertLineBreak(result, indent);
            this._insertLineBreak(result, indent);
        }
        else if (insertNewLine || needsListSeparator) {
            this._insertLineBreak(result, indent);
        }
    }

    private _serializeListBlock(
        state: IOrderListState | IBulletListState | ITaskListState,
        result: string[],
        indent: string,
        listIndent: string,
        context: {
            previousList?: IWrittenList;
            needsParagraphSeparator: boolean;
            next?: TState;
            isTightItem: boolean;
        },
    ): IWrittenList {
        const { previousList, needsParagraphSeparator, next, isTightItem } = context;
        // The enclosing item determines the separator. Recursing into a
        // quoted list must not affect the next sibling's tightness.
        const meta = deepClone(state.meta);
        if (state.name !== 'bullet-list' && 'sourceMarkers' in meta && !this._shouldPreserveOrderMarkers(state))
            delete meta.sourceMarkers;

        this._separateLists(result, indent, previousList, state, meta, needsParagraphSeparator || !isTightItem);

        const list = listContext(state, meta, indent, next, isTightItem);
        this._listType.push(list);
        const tail = isTightItem ? listContinuation(state, next) : undefined;
        const text = endList(this._serializeList(state, indent, listIndent), indent, tail);
        result.push(text);
        this._listType.pop();

        // An unprefixed continuation already separates quoted lists. A
        // second separator would insert a visible HTML block on reopening.
        const endsOnLazyLine = !!list.lazyEnd && !text.startsWith(indent, text.lastIndexOf('\n', text.length - 2) + 1);
        return { name: state.name, meta, endsOnLazyLine, endsOnEmptyItem: endsOnEmptyItem(state) };
    }

    // Source markers only hold while the list keeps the items it was parsed
    // with: an insert, delete or reorder breaks the per-item match, and the
    // list falls back to numbering from `start`.
    private _shouldPreserveOrderMarkers(state: IOrderListState | ITaskListState) {
        const sourceMarkers = 'sourceMarkers' in state.meta
            ? state.meta.sourceMarkers
            : undefined;
        if (!sourceMarkers || sourceMarkers.length !== state.children.length)
            return false;

        return state.children.every((child, index) =>
            child.meta?.orderMarker === sourceMarkers[index],
        );
    }

    private _listNeedsParagraphSeparator(state: TList, previous: TState | undefined, tight: boolean): boolean {
        if (previous?.name !== 'paragraph' || !previous.text.trim() || (tight && definitionBeforeText(previous.text, '')))
            return false;
        return this._cannotInterruptParagraph(state);
    }

    private _cannotInterruptParagraph(state: TList): boolean {
        // CommonMark §5.2 requires a blank line before empty items or non-1 decimal markers.
        if (state.name !== 'bullet-list' && 'start' in state.meta) {
            const { style = 'decimal', delimiter, start } = state.meta;
            if (style !== 'decimal' || delimiter === '()')
                return false;
            const marker = this._shouldPreserveOrderMarkers(state)
                ? state.meta.sourceMarkers?.[0]
                : undefined;
            if (marker ? !/^1[.)]$/.test(marker) : start !== 1)
                return true;
        }
        if (state.name === 'task-list')
            return false;
        const first = state.children[0]?.children[0];
        return !first || (first.name === 'paragraph' && first.text.trim() === '');
    }

    private _serializeListItemBlock(
        state: IListItemState | ITaskListItemState,
        result: string[],
        indent: string,
        listIndent: string,
        firstItem: boolean,
    ) {
        const { loose } = this._listType[this._listType.length - 1].meta;

        if (loose)
            this._insertLineBreak(result, indent);

        // An item of a tight list keeps its direct children blank-line free
        // unless a pair of them genuinely needs a separator.
        result.push(this._serializeListItem(state, indent + listIndent, !loose, firstItem));
    }

    private _insertLineBreak(result: unknown[], indent: string) {
        if (!result.length)
            return;
        // Blank lines inside a list item should be empty, not carry the
        // item's indent as trailing whitespace. For blockquote-style indents
        // like `> ` we keep the `>` so the quote stays continuous — only
        // strip the trailing run of plain spaces.
        result.push(indent ? `${indent.replace(/ +$/, '')}\n` : '\n');
    }

    private _serializeFrontMatter(state: IFrontmatterState) {
        let startToken;
        let endToken;
        switch (state.meta.lang) {
            case 'yaml':
                startToken = '---\n';
                endToken = '---\n';
                break;

            case 'toml':
                startToken = '+++\n';
                endToken = '+++\n';
                break;

            case 'json':
                if (state.meta.style === ';') {
                    startToken = ';;;\n';
                    endToken = ';;;\n';
                }
                else {
                    startToken = '{\n';
                    endToken = '}\n';
                }
                break;
        }

        const result = [];
        result.push(startToken);
        const { text } = state;
        const lines = text.split('\n');

        for (const line of lines)
            result.push(`${line}\n`);

        result.push(endToken);

        return result.join('');
    }

    private _serializeAtxHeading(state: IAtxHeadingState, indent: string) {
        return `${indent}${state.text}\n`;
    }

    private _serializeSetextHeading(state: ISetextHeadingState, indent: string) {
        return `${indentLines(state.text, indent)}\n${indent}${state.syntax.underline}\n`;
    }

    private _serializeCodeBlock(state: ICodeBlockState, indent: string) {
        const { text, meta } = state;
        if (meta.type !== 'fenced')
            return `${indentLines(text, `${indent}    `)}\n`;

        // An info string containing a backtick needs a tilde fence.
        const marker = meta.fenceChar === '~' || meta.lang.includes('`') ? '~' : '`';
        const fence = marker.repeat(this._codeFenceLength(text, meta.fenceLength, marker));
        // A leading tilde in the info string must not lengthen the opening
        // fence, which would leave the closing fence inside the code block.
        const info = meta.lang.startsWith(marker) ? ` ${meta.lang}` : meta.lang;
        return fencedBlock(text, indent, fence, info);
    }

    // The opening fence must be longer than any interior line made only of the
    // same fence character (else that line closes the block early), at least as
    // long as the original fence, and never shorter than the markdown minimum
    // of 3.
    private _codeFenceLength(text: string, stored: number | undefined, fenceChar: '`' | '~'): number {
        const minimum = Math.max(3, stored ?? 3);
        if (!text.includes(fenceChar.repeat(3)))
            return minimum;
        const width = rustFenceWidth(text, fenceChar);
        if (width !== undefined)
            return Math.max(minimum, width);

        const fenceRun = fenceChar === '`' ? /^`+$/ : /^~+$/;
        let longestInterior = 0;
        for (const line of text.split('\n')) {
            const trimmed = line.trim();
            if (fenceRun.test(trimmed))
                longestInterior = Math.max(longestInterior, trimmed.length);
        }

        return Math.max(minimum, longestInterior + 1);
    }

    private _serializeHtmlBlock(state: IHtmlBlockState, indent: string) {
        return `${indentLines(htmlText(state.text), indent)}\n`;
    }

    private _serializeMathBlock(state: IMathBlockState, indent: string) {
        return state.meta.mathStyle === ''
            ? fencedBlock(state.text, indent, '$$', '')
            : fencedBlock(state.text, indent, '```', 'math');
    }

    private _serializeDiagramBlock(state: IDiagramState, indent: string) {
        return fencedBlock(state.text, indent, '```', state.meta.type);
    }

    private _serializeAlert(state: IGithubAlertState, indent: string) {
        const prefix = `${indent}> `;
        let body = this._convertStatesToMarkdown(state.children, prefix);
        const first = state.children[0];
        if (!state.meta.blankLineAfterMarker && first && isAnyListState(first)) {
            // Non-decimal markers need the first lazy line used on import.
            if ('style' in first.meta && first.meta.style && first.meta.style !== 'decimal')
                body = body.slice(prefix.length);
            else if (this._cannotInterruptParagraph(first))
                body = keepAlertListStart(body, prefix);
        }
        // Match the empty line emitted by _insertLineBreak for a plain quote.
        // Toggling alert rendering must not add or remove trailing whitespace.
        const separator = state.meta.blankLineAfterMarker && body.trim() ? `${indent}>\n` : '';
        return `${prefix}${githubAlertMarker(state.meta)}\n${separator}${body}`;
    }

    private _serializeBlockquote(state: IBlockQuoteState, indent: string) {
        const { children, meta } = state;

        if (meta?.style === 'fenced') {
            const inner = this._convertStatesToMarkdown(children, indent);
            return `${indent}>>>\n${inner}${indent}>>>\n`;
        }

        const newIndent = `${indent}> `;
        return this._convertStatesToMarkdown(children, newIndent);
    }

    private _serializeFootnote(state: IFootnoteBlockState, indent: string) {
        // Prefix the first line with [^id]: and indent continuation blocks by four spaces.
        const { meta, children } = state;
        const innerIndent = `${indent}    `;
        const inner = this._convertStatesToMarkdown(children, innerIndent);
        if (!inner)
            return `${indent}[^${meta.identifier}]:\n`;
        // Whitespace after the colon belongs to the marker. Start an indented
        // first line on its own row so the parser keeps the body's own spaces.
        if (inner.startsWith(innerIndent) && /^[ \t]/.test(inner.slice(innerIndent.length)))
            return `${indent}[^${meta.identifier}]:\n${inner}`;
        const prefix = `${indent}[^${meta.identifier}]: `;
        // Strip the inner indent off the first non-empty line so the prefix
        // sits flush, leaving subsequent lines at the four-space indent.
        const stripped = inner.replace(innerIndent, '');
        return `${prefix}${stripped}`;
    }

    private _serializeTable(state: ITableState, indent: string) {
        const result: string[] = [];
        const row = state.children.length;
        const tableData = [];

        for (const rowState of state.children) {
            tableData.push(
                rowState.children.map(cell => escapeText(cell.text.trim())),
            );
        }

        const columnWidth = state.children[0].children.map(th => ({
            width: 5,
            align: th.meta.align,
        }));

        let i;
        let j;

        for (i = 0; i < row; i++) {
            const cells = Math.min(tableData[i].length, columnWidth.length);
            for (j = 0; j < cells; j++) {
                columnWidth[j].width = Math.max(
                    columnWidth[j].width,
                    stringWidth(tableData[i][j]) + 2,
                ); // add 2, because have two space around text
            }
        }

        tableData.forEach((r, i) => {
            const rs
                = `${indent
                }|${
                    r
                        .slice(0, columnWidth.length)
                        .map((cell, j) => {
                            // Pad by visual column width, not code-unit length,
                            // so combining marks and wide characters stay
                            // aligned (#1983). One leading space + cell + fill.
                            const fill = columnWidth[j].width - 1 - stringWidth(cell);

                            return ` ${cell}${' '.repeat(Math.max(fill, 0))}`;
                        })
                        .join('|')
                }|`;
            result.push(rs);
            if (i === 0) {
                const cutOff
                    = `${indent
                    }|${
                        columnWidth
                            .map(({ width, align }) => {
                                let raw = '-'.repeat(width - 2);
                                switch (align) {
                                    case 'left':
                                        raw = `:${raw} `;
                                        break;

                                    case 'center':
                                        raw = `:${raw}:`;
                                        break;

                                    case 'right':
                                        raw = ` ${raw}:`;
                                        break;
                                    default:
                                        raw = ` ${raw} `;
                                        break;
                                }

                                return raw;
                            })
                            .join('|')
                    }|`;
                result.push(cutOff);
            }
        });

        return `${result.join('\n')}\n`;
    }

    private _serializeList(
        state: IBulletListState | IOrderListState | ITaskListState,
        indent: string,
        listIndent: string,
    ) {
        const { children } = state;

        return this._convertStatesToMarkdown(children, indent, listIndent);
    }

    private _serializeListItem(
        state: IListItemState | ITaskListItemState,
        indent: string,
        isTightItem: boolean,
        firstItem: boolean,
    ) {
        const context = this._listType[this._listType.length - 1];
        const { meta: listInfo, wideItem } = context;
        const marker = 'marker' in listInfo ? listInfo.marker : undefined;
        const isUnorderedList = !!marker;
        const { children, name } = state;
        let itemMarker;

        if (isUnorderedList) {
            itemMarker = marker ? `${marker} ` : '- ';
        }
        else if ('start' in listInfo) {
            const firstText = name === 'list-item' && children[0]?.name === 'paragraph' ? children[0].text : '';
            itemMarker = this._orderedItemMarker(listInfo, firstText, firstItem);
        }
        else {
            itemMarker = '- ';
        }

        if (wideItem?.item === state) {
            const widened = widenMarker(indent, itemMarker, children[0], wideItem.pad, wideItem.minimum);
            itemMarker = widened.marker;
            indent = widened.indent;
        }
        const layout = this._listItemIndent(indent, itemMarker);
        indent = layout.indent;
        const { newIndent, container, contentColumn } = layout;

        // Additional nesting indentation beyond the parent item’s content column;
        // CommonMark already permits nesting at that column.
        let listIndent = '';
        const { _listIndentation: listIndentation } = this;
        if (listIndentation === 'dfm')
            listIndent = ' '.repeat(Math.max(0, 4 - itemMarker.length));
        else if (listIndentation === 'number')
            listIndent = ' '.repeat(this._listIndentationCount - 1);

        if (name === 'task-list-item')
            itemMarker += state.meta.checked ? '[x] ' : '[ ] ';

        if (!children.length)
            return `${indent}${itemMarker}\n`;

        let content = this._convertStatesToMarkdown(children, newIndent, listIndent, isTightItem);
        if (container && needsLazyEnd(context, state, contentColumn))
            content = quotedListTail(content, container, state);
        return joinItem(state, itemMarker, content, layout);
    }

    // The next item's marker with the spaces after it; advances the list's count.
    private _orderedItemMarker(listInfo: Extract<TListMeta, { start: number }>, firstText: string, firstItem: boolean): string {
        const style = listInfo.style ?? 'decimal';
        const preservedMarker = listInfo.sourceMarkers?.shift();
        // NOTE: GitHub and Bitbucket limit the list count to 99 but this is nowhere defined.
        //  We limit the number to 99 for Daring Fireball Markdown to prevent indentation issues.
        let n = listInfo.start++;
        if (style === 'decimal' && ((this._listIndentation === 'dfm' && n > 99) || n > 999999999))
            n = 1;
        const orderMarker = (preservedMarker && parseListMarker(preservedMarker, style))
            || { value: n, style, delimiter: listInfo.delimiter };

        return `${preservedMarker || formatListMarker(orderMarker, firstItem ? 'first' : 'continuation')}${' '.repeat(minSpacesAfterMarker(orderMarker, firstText))}`;
    }

    private _listItemIndent(indent: string, itemMarker: string) {
        const quoteEnd = indent.lastIndexOf('>');
        const container = quoteEnd < 0 ? '' : `${indent.slice(0, quoteEnd + 1)} `;
        const startColumn = indentationWidth(container);
        if (this._listIndentation === 'tab') {
            const prefix = indent.slice(container.length);
            // Marked restarts tab columns after each "> "; satisfy that origin too.
            const quotePadding = container && prefix ? Math.max(0, 2 - startColumn % 4) : 0;
            indent = container + (container
                ? indentWithTabs(indentationWidth(prefix, startColumn) + quotePadding, startColumn)
                : indentToTabStop(prefix));
        }
        const contentColumn = indentationWidth(indent + itemMarker) - startColumn;
        const newIndent = this._listIndentation === 'tab'
            ? container + indentWithTabs(contentColumn, startColumn)
            : indent + ' '.repeat(itemMarker.length);
        return { indent, newIndent, container, contentColumn };
    }
}
