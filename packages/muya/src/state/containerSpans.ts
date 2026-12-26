import type { TListItemInfo } from './containerState';
import type { TState } from './types';
import { splitIntoRuns } from '../utils/marked/compatibleTaskList';
import { buildListItemState, buildListState, buildTableState } from './containerState';

// Keep in sync with rust/src/blocks/containers.rs. Each container owns
// its complete source span, including the markers outside its child text.
export const QUOTE = 10;
export const LIST = 11;
export const LOOSE_LIST = 12;
export const TABLE = 13;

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
    nested?: TState[];
    width: number;
}

const SPACING = [' ', ' [ ] ', ' [x] '];

function isDelimiter(suffix: string | undefined): suffix is Exclude<IListEntry['bulletMarkerOrDelimiter'], ''> {
    return suffix === '.' || suffix === ')' || suffix === '-' || suffix === '*' || suffix === '+';
}

function listEntry(text: string, spans: Uint32Array, i: number, cursor: number, end: number): IListEntry | undefined {
    if (i + 2 >= spans.length)
        return;
    const body = spans[i];
    const stop = spans[i + 1];
    const status = spans[i + 2];
    const markerEnd = body - (status ? 5 : 1);
    if (markerEnd <= cursor || body >= stop || stop > end || status > 2)
        return;
    const marker = text.slice(cursor, markerEnd);
    const suffix = marker.at(-1);
    if (!isDelimiter(suffix))
        return;
    const ordered = suffix === '.' || suffix === ')';
    if (ordered ? !/^\d{1,9}[.)]$/.test(marker) : marker.length !== 1)
        return;
    const prefix = text.slice(markerEnd, body);
    if (prefix !== SPACING[status] && !(status === 2 && prefix === ' [X] '))
        return;
    const content = text.slice(body, stop);
    if (content.includes('\n'))
        return;
    return {
        text: content,
        width: marker.length + 1,
        listItemType: status ? 'task' : ordered ? 'order' : 'bullet',
        bulletMarkerOrDelimiter: suffix,
        checked: status === 2,
        orderMarker: ordered ? marker : undefined,
    };
}

interface IListResult {
    next: number;
    states: TState[];
}

function lineStart(text: string, cursor: number, indent: number): number | undefined {
    const start = cursor + indent;
    if (start > text.length || text.slice(cursor, start) !== ' '.repeat(indent))
        return;
    return start;
}

function itemGap(text: string, cursor: number, end: number, indent: number) {
    if (text[cursor] !== '\n')
        return;
    let line = cursor + 1;
    while (line < end && text[line] === '\n')
        line++;
    const next = lineStart(text, line, indent);
    if (next !== undefined && next < end)
        return { next, blank: line > cursor + 1 };
}

function childList(text: string, spans: Uint32Array, i: number, indent: number, limit: number, cursor: number, depth: number) {
    const start = lineStart(text, cursor + 1, indent);
    if (text[cursor] !== '\n' || start === undefined || spans[i] !== start || spans[i + 1] > limit)
        return;
    return listStates(text, spans, i, indent, depth + 1);
}

export function listStates(text: string, spans: Uint32Array, i: number, indent = 0, depth = 1): IListResult | undefined {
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
        const item = listEntry(text, spans, i, cursor, end);
        if (!item || (delimiter && delimiter !== item.bulletMarkerOrDelimiter))
            return;
        delimiter = item.bulletMarkerOrDelimiter;
        classified.push({ item, listItemType: item.listItemType });
        cursor = spans[i + 1];
        i += 3;
        // A child list is in source order directly after its owning item.
        if (cursor < end && spans[i + 2] === LIST) {
            const child = childList(text, spans, i, indent + item.width, end, cursor, depth);
            if (!child)
                return;
            item.nested = child.states;
            cursor = spans[i + 1];
            i = child.next;
        }
        if (cursor < end) {
            const gap = itemGap(text, cursor, end, indent);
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
            child.children.push({ name: 'paragraph', text: item.text });
            if (item.nested)
                child.children.push(...item.nested);
            children.push(child);
        }
        return state;
    });
    return { next: i, states };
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
