import type { TListItemInfo } from './containerState';
import type { TState } from './types';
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
    width: number;
}

const SPACING = [' ', ' [ ] ', ' [x] ', ' > '];

function isDelimiter(suffix: string | undefined): suffix is Exclude<IListEntry['bulletMarkerOrDelimiter'], ''> {
    return suffix === '.' || suffix === ')' || suffix === '-' || suffix === '*' || suffix === '+';
}

function itemMarker(text: string, cursor: number, body: number, stop: number, status: number) {
    if (status === EMPTY_ITEM) {
        // Empty items cover the literal marker and at most one trailing space.
        if (body !== cursor || body >= stop)
            return;
        return text.slice(cursor, text[stop - 1] === ' ' ? stop - 1 : stop);
    }
    if (status >= SPACING.length || body >= stop)
        return;
    const markerEnd = body - SPACING[status].length;
    if (markerEnd <= cursor)
        return;
    const prefix = text.slice(markerEnd, body);
    if (prefix !== SPACING[status] && !(status === 2 && prefix === ' [X] '))
        return;
    return text.slice(cursor, markerEnd);
}

function listEntry(text: string, spans: Uint32Array, i: number, cursor: number, end: number): IListEntry | undefined {
    if (i + 2 >= spans.length)
        return;
    const body = spans[i];
    const stop = spans[i + 1];
    const status = spans[i + 2];
    if (stop > end)
        return;
    const marker = itemMarker(text, cursor, body, stop, status);
    if (!marker)
        return;
    const suffix = marker.at(-1);
    if (!isDelimiter(suffix))
        return;
    const ordered = suffix === '.' || suffix === ')';
    if (ordered ? !/^\d{1,9}[.)]$/.test(marker) : marker.length !== 1)
        return;
    const content = status === EMPTY_ITEM ? '' : text.slice(body, stop);
    if (content.includes('\n'))
        return;
    return {
        text: content,
        quoted: status === QUOTED_ITEM,
        width: marker.length + 1,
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

function lineStart(text: string, cursor: number, prefix: string): number | undefined {
    return text.startsWith(prefix, cursor) ? cursor + prefix.length : undefined;
}

function itemGap(text: string, cursor: number, end: number, prefix: string) {
    if (text[cursor] !== '\n')
        return;
    let line = cursor + 1;
    const quoted = prefix.startsWith('>');
    while (line < end) {
        if (quoted && text[line] !== '>')
            return;
        let stop = line + Number(quoted);
        while (stop < end && text[stop] === ' ')
            stop++;
        if (text[stop] !== '\n')
            break;
        line = stop + 1;
    }
    const next = lineStart(text, line, prefix);
    if (next !== undefined && next < end)
        return { next, blank: line > cursor + 1 };
}

function childList(text: string, spans: Uint32Array, i: number, prefix: string, limit: number, cursor: number, depth: number) {
    const start = lineStart(text, cursor + 1, prefix);
    if (text[cursor] !== '\n' || start === undefined || spans[i] !== start || spans[i + 1] > limit)
        return;
    return listStates(text, spans, i, prefix, depth + 1);
}

// Consume only the indexed lines of this item. A gap or a missing line
// invalidates the complete document index, just like a missing child list.
function isContinuation(kind: number) {
    return kind === CONTINUATION || kind === LAZY_CONTINUATION;
}

function listContinuation(text: string, spans: Uint32Array, i: number, prefix: string, width: number, limit: number) {
    const lines: string[] = [];
    const indent = prefix + ' '.repeat(width);
    do {
        const previous = spans[i - 2];
        const start = spans[i];
        const end = spans[i + 1];
        const expected = spans[i + 2] === CONTINUATION ? indent : prefix;
        if (text[previous] !== '\n' || start !== lineStart(text, previous + 1, expected)
            || start >= end || end > limit || text.slice(start, end).includes('\n')) {
            return;
        }
        lines.push(text.slice(start, end));
        i += 3;
    } while (isContinuation(spans[i + 2]));
    return { next: i, text: lines.join('\n') };
}

function wrappedItem(text: string, spans: Uint32Array, i: number, cursor: number, end: number, prefix: string) {
    const item = listEntry(text, spans, i, cursor, end);
    if (!item)
        return;
    i += 3;
    if (spans[i - 2] < end && isContinuation(spans[i + 2])) {
        const wrap = listContinuation(text, spans, i, prefix, item.width, end);
        if (!wrap || item.quoted || !item.text)
            return;
        item.text += `\n${wrap.text}`;
        i = wrap.next;
    }
    return { item, next: i };
}

export function isListKind(kind: number) {
    return kind === LIST || kind === LOOSE_LIST;
}

export function listStates(text: string, spans: Uint32Array, i: number, prefix = '', depth = 1): IListResult | undefined {
    const start = spans[i];
    const end = spans[i + 1];
    if (depth > 16 || start >= end || end > text.length)
        return;
    const loose = spans[i + 2] === LOOSE_LIST;
    const classified: Array<{ item: IListEntry; listItemType: IListEntry['listItemType'] }> = [];
    let cursor = start;
    let delimiter = '';
    let foundGap = false;
    i += 3;
    while (cursor < end) {
        const entry = wrappedItem(text, spans, i, cursor, end, prefix);
        if (!entry || (delimiter && delimiter !== entry.item.bulletMarkerOrDelimiter))
            return;
        const { item } = entry;
        delimiter = item.bulletMarkerOrDelimiter;
        classified.push({ item, listItemType: item.listItemType });
        i = entry.next;
        cursor = spans[i - 2];
        // A child list is in source order directly after its owning item.
        if (cursor < end && isListKind(spans[i + 2])) {
            if (!item.text)
                return;
            const child = childList(text, spans, i, prefix + ' '.repeat(item.width), end, cursor, depth);
            if (!child)
                return;
            item.nested = child.states;
            cursor = spans[i + 1];
            i = child.next;
        }
        if (cursor < end) {
            const gap = itemGap(text, cursor, end, prefix);
            if (!gap)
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
