import type { TListItemInfo } from './containerState';
import type { TState } from './types';
import { indentationWidth } from '../utils/indentation';
import { splitIntoRuns } from '../utils/marked/compatibleTaskList';
import { buildListItemState, buildListState, buildTableState } from './containerState';

// Keep in sync with rust/src/blocks/containers.rs. Each container owns
// its complete source span, including the markers outside its child text.
export const QUOTE = 10;
const LIST = 11;
const LOOSE_LIST = 12;
export const TABLE = 13;
const CONTINUATION = 22;
const LAZY_CONTINUATION = 29;
const EMPTY_ITEM = 30;
const QUOTED_ITEM = 3;

export function quoteState(raw: string, depth = 1): TState | undefined {
    const children: TState[] = [];
    for (const paragraph of raw.split('\n>\n')) {
        const lines = paragraph.split('\n');
        if (!lines.every(line => line.startsWith('> ') && line.length > 2))
            return;
        const body = lines.map(line => line.slice(2)).join('\n');
        if (body.startsWith('> ')) {
            if (depth >= 16)
                return;
            const nested = quoteState(body, depth + 1);
            if (!nested)
                return;
            children.push(nested);
        }
        else {
            children.push({ name: 'paragraph', text: body });
        }
    }
    return { name: 'block-quote', children };
}

interface IListEntry extends TListItemInfo {
    text: string;
    quoted: boolean;
    nested?: TState[];
    contentColumn: number;
    padding: number;
}

interface IListLevel {
    prefix: string;
    depth: number;
    column: number;
    parentColumn: number;
}

const PREFIXES = ['', '[ ] ', '[x] ', '> '];

function isDelimiter(suffix: string | undefined): suffix is Exclude<IListEntry['bulletMarkerOrDelimiter'], ''> {
    return suffix === '.' || suffix === ')' || suffix === '-' || suffix === '*' || suffix === '+';
}

function itemMarker(text: string, cursor: number, body: number, stop: number, status: number, relative: number) {
    if (status === EMPTY_ITEM) {
        // An empty first line always has one column of padding. Its marker
        // stays in the index even when the next line provides the text.
        if (body !== cursor || body >= stop)
            return;
        const marker = text.slice(cursor, stop).replace(/[ \t]$/, '');
        return { marker, width: marker.length + 1 };
    }
    if (status >= PREFIXES.length || body >= stop)
        return;
    const gapEnd = body - PREFIXES[status].length;
    const prefix = text.slice(gapEnd, body);
    if (prefix !== PREFIXES[status] && !(status === 2 && prefix === '[X] '))
        return;
    let markerEnd = gapEnd;
    while (markerEnd > cursor && (text[markerEnd - 1] === ' ' || text[markerEnd - 1] === '\t'))
        markerEnd--;
    if (markerEnd <= cursor || markerEnd === gapEnd)
        return;
    const marker = text.slice(cursor, markerEnd);
    const padding = indentationWidth(text.slice(markerEnd, gapEnd), relative + marker.length);
    if (padding <= 4)
        return { marker, width: marker.length + padding };
}

function listEntry(text: string, spans: Uint32Array, i: number, cursor: number, end: number, level: IListLevel): IListEntry | undefined {
    if (i + 2 >= spans.length)
        return;
    const body = spans[i];
    const stop = spans[i + 1];
    const status = spans[i + 2];
    if (stop > end)
        return;
    const parsed = itemMarker(text, cursor, body, stop, status, level.column - level.parentColumn);
    if (!parsed)
        return;
    const { marker, width } = parsed;
    const suffix = marker.at(-1);
    if (!isDelimiter(suffix))
        return;
    const ordered = suffix === '.' || suffix === ')';
    if (ordered ? !/^\d{1,9}[.)]$/.test(marker) : marker.length !== 1)
        return;
    const content = status === EMPTY_ITEM ? '' : text.slice(body, stop);
    if (/[\n\t]/.test(content) || content.startsWith(' '))
        return;
    if (status === 0 && /^(?:\[[ x]\]|>) /i.test(content))
        return;
    return {
        text: content,
        quoted: status === QUOTED_ITEM,
        contentColumn: level.column + width,
        padding: width - marker.length,
        listItemType: status === 1 || status === 2 ? 'task' : ordered ? 'order' : 'bullet',
        bulletMarkerOrDelimiter: suffix,
        checked: status === 2,
        orderMarker: ordered ? marker : undefined,
    };
}

interface IListResult {
    delimiter: string;
    next: number;
    states: TState[];
}

// Physical source indices are UTF-16 offsets. Only the indentation, never
// the item payload, can be expanded to a four-column tab stop.
function lineStart(text: string, cursor: number, prefix: string) {
    if (!text.startsWith(prefix, cursor))
        return;
    const from = cursor + prefix.length;
    let next = from;
    while (text[next] === ' ' || text[next] === '\t')
        next++;
    return { next, column: indentationWidth(text.slice(from, next)) };
}

function itemGap(text: string, cursor: number, end: number, prefix: string, empty = false) {
    if (text[cursor] !== '\n')
        return;
    let line = cursor + 1;
    const quoted = prefix.startsWith('>');
    while (line < end) {
        if (quoted && text[line] !== '>')
            return;
        let stop = line + Number(quoted);
        while (stop < end && (text[stop] === ' ' || text[stop] === '\t'))
            stop++;
        if (text[stop] !== '\n')
            break;
        if (empty && line > cursor + 1)
            return; // Two blanks after a bare marker can terminate the list.
        line = stop + 1;
    }
    const start = lineStart(text, line, prefix);
    if (start && start.next < end)
        return { ...start, blank: line > cursor + 1 };
}

function childList(text: string, spans: Uint32Array, i: number, level: IListLevel, limit: number, cursor: number, item: IListEntry) {
    if (!item.text || item.quoted)
        return;
    const parentColumn = item.contentColumn;
    const gap = itemGap(text, cursor, limit, level.prefix);
    if (!gap || gap.column < parentColumn || gap.column > parentColumn + 3
        || spans[i] !== gap.next || spans[i + 1] > limit) {
        return;
    }
    if (!/^(?:[*+-]|1[.)])[ \t]+[^ \t\n]/.test(text.slice(gap.next, spans[i + 4])))
        return;
    const child = readList(text, spans, i, { prefix: level.prefix, depth: level.depth + 1, column: gap.column, parentColumn });
    if (child)
        return { ...child, blank: gap.blank };
}

// Consume only the indexed lines of this item. A gap or a missing line
// invalidates the complete document index, just like a missing child list.
function isContinuation(kind: number) {
    return kind === CONTINUATION || kind === LAZY_CONTINUATION;
}

function listContinuation(text: string, spans: Uint32Array, i: number, level: IListLevel, item: IListEntry, limit: number) {
    const lines: string[] = [];
    do {
        const previous = spans[i - 2];
        const start = spans[i];
        const end = spans[i + 1];
        const lazy = spans[i + 2] === LAZY_CONTINUATION;
        if (lazy && (level.depth !== 1 || (!lines.length && (!item.text || item.padding === 4))))
            return;
        const indent = lineStart(text, previous + 1, level.prefix);
        if (text[previous] !== '\n' || !indent || start !== indent.next || indent.column !== (lazy ? 0 : item.contentColumn)
            || start >= end || end > limit || /[\n\t]/.test(text.slice(start, end))) {
            return;
        }
        lines.push(text.slice(start, end));
        i += 3;
    } while (isContinuation(spans[i + 2]));
    return { next: i, text: lines.join('\n') };
}

function wrappedItem(text: string, spans: Uint32Array, i: number, cursor: number, end: number, level: IListLevel, start: number) {
    // A bare dash after a tabbed child may underline the parent paragraph.
    if (level.depth > 1 && spans[i + 2] === EMPTY_ITEM && text.startsWith('-\t', start))
        return;
    const item = listEntry(text, spans, i, cursor, end, level);
    if (!item)
        return;
    i += 3;
    if (spans[i - 2] < end && isContinuation(spans[i + 2])) {
        const wrap = listContinuation(text, spans, i, level, item, end);
        if (!wrap || item.quoted)
            return;
        item.text = item.text ? `${item.text}\n${wrap.text}` : wrap.text;
        i = wrap.next;
    }
    return { item, next: i };
}

export function isListKind(kind: number) {
    return kind === LIST || kind === LOOSE_LIST;
}

export function listStates(text: string, spans: Uint32Array, i: number, prefix = ''): IListResult | undefined {
    return readList(text, spans, i, { prefix, depth: 1, column: 0, parentColumn: 0 });
}

function readList(text: string, spans: Uint32Array, i: number, level: IListLevel): IListResult | undefined {
    const start = spans[i];
    const end = spans[i + 1];
    if (level.depth > 16 || start >= end || end > text.length)
        return;
    const loose = spans[i + 2] === LOOSE_LIST;
    const classified: Array<{ item: IListEntry; listItemType: IListEntry['listItemType'] }> = [];
    let cursor = start;
    let delimiter = '';
    let foundGap = false;
    i += 3;
    while (cursor < end) {
        const entry = wrappedItem(text, spans, i, cursor, end, level, start);
        if (!entry || (delimiter && delimiter !== entry.item.bulletMarkerOrDelimiter))
            return;
        const { item } = entry;
        delimiter = item.bulletMarkerOrDelimiter;
        classified.push({ item, listItemType: item.listItemType });
        i = entry.next;
        cursor = spans[i - 2];
        // A child list is in source order directly after its owning item.
        if (cursor < end && isListKind(spans[i + 2])) {
            const child = childList(text, spans, i, level, end, cursor, item);
            if (!child)
                return;
            foundGap ||= child.blank;
            item.nested = child.states;
            cursor = spans[i + 1];
            i = child.next;
        }
        if (cursor < end) {
            const gap = itemGap(text, cursor, end, level.prefix, !item.text);
            if (!gap || gap.column !== level.column)
                return;
            foundGap ||= gap.blank;
            cursor = gap.next;
        }
    }
    if (!classified.length || loose !== foundGap)
        return;
    const first = classified[0].item.orderMarker;
    const runs = splitIntoRuns({
        type: 'list',
        raw: text.slice(start, end),
        ordered: !!first,
        start: first ? Number(first.slice(0, -1)) : '',
        loose,
    }, classified);
    const states = runs.map((run) => {
        const state = buildListState(run);
        const children: TState[] = state.children;
        for (const item of run.items) {
            const child = buildListItemState(item);
            const paragraph = { name: 'paragraph' as const, text: item.text };
            child.children.push(item.quoted ? { name: 'block-quote', children: [paragraph] } : paragraph);
            if (item.nested)
                child.children.push(...item.nested);
            children.push(child);
        }
        return state;
    });
    return { delimiter, next: i, states };
}

const ALIGNMENT = [null, 'left', 'right', 'center'];

function tableCell(text: string, spans: Uint32Array, i: number, cursor: number, end: number) {
    if (i + 2 >= spans.length)
        return;
    const from = spans[i];
    const to = spans[i + 1];
    if (from !== cursor || to < from || to >= end || text[to] !== '|')
        return;
    const raw = text.slice(from, to);
    if (raw.includes('\n') || raw.endsWith('\\') || (raw.includes('|') && /(?<!\\)\||\\\\\|/.test(raw)))
        return;
    return { raw, next: to + 1, kind: spans[i + 2] };
}

export function tableState(text: string, spans: Uint32Array, i: number) {
    let cursor = spans[i];
    const end = spans[i + 1];
    const rows: { text: string }[][] = [];
    const align: (string | null)[] = [];
    i += 3;
    for (let line = 0; cursor < end; line++) {
        if (text[cursor++] !== '|')
            return;
        const row: { text: string }[] = [];
        for (;;) {
            const cell = tableCell(text, spans, i, cursor, end);
            if (!cell)
                return;
            const { raw, kind } = cell;
            if (line === 1) {
                if (kind >= ALIGNMENT.length || !/^ *:?-+:? *$/.test(raw))
                    return;
                align.push(ALIGNMENT[kind]);
            }
            else {
                if (kind)
                    return;
                row.push({ text: raw.trim().replace(/\\\|/g, '|') });
            }
            i += 3;
            cursor = cell.next;
            if (cursor === end || text[cursor] === '\n')
                break;
        }
        if (line !== 1)
            rows.push(row);
        if (line && (line === 1 ? align : row).length !== rows[0].length)
            return;
        if (cursor < end) {
            cursor++;
            if (cursor === end)
                return;
        }
    }
    const [header, ...body] = rows;
    if (!header || !align.length)
        return;
    return { next: i, state: buildTableState({ header, align, rows: body }) };
}
