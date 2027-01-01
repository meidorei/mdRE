import type { TState } from './types';
import { parseReferenceDefinition } from '../inline/referenceDefinitions';
import { parseFenceLine } from '../utils';
import { matchGithubAlertMarker } from '../utils/githubAlerts';
import frontMatter from '../utils/marked/frontMatter';
import { isListKind, listStates, QUOTE, quoteState, TABLE, tableState } from './containerSpans';
import { FOOTNOTE, footnoteState } from './footnoteSpans';
import { buildCodeState, buildFrontMatterState, buildHeadingState, buildMathState, isFenceClose } from './leafState';

// Matches rust/src/blocks.rs. Values 1..6 are ATX heading levels.
const SETEXT = 7;
const RULE = 8;
const FENCE = 9;
const FRONT_MATTER = 14;
const DOLLAR_MATH = 15;
const MATH_FENCE = 16;
const ALERT = 17;
const FENCED_QUOTE = 18;
const INDENTED_CODE = 19;
const REFERENCES = 20;
const HTML = 21;
const QUOTED_BLOCKS = 26;
const ALERT_BLOCKS = 27;
const LAZY_QUOTE = 28;
const MULTILINE_REFERENCE = 36;

function onlyLineFeeds(markdown: string, start: number, end: number) {
    for (let i = start; i < end; i++) {
        if (markdown.charCodeAt(i) !== 10)
            return false;
    }
    return true;
}

function isHeading(text: string, level: number) {
    return !text.includes('\n') && text.startsWith('#'.repeat(level))
        && (text.length === level || text[level] === ' ');
}

function isParagraph(text: string) {
    return !text.startsWith('\n') && !text.endsWith('\n') && !text.includes('\n\n') && !/^#{1,6}(?:\s|$)/.test(text);
}

function extensionState(raw: string, kind: number): TState | undefined {
    const first = raw.indexOf('\n');
    if (first < 0)
        return;
    const marker = raw.slice(0, first);
    if (kind === FRONT_MATTER) {
        const { token, src } = frontMatter(`${raw}\n`);
        if (token && !src)
            return buildFrontMatterState(token.lang, token.style, token.text);
    }
    if (kind === ALERT) {
        const type = matchGithubAlertMarker(marker.slice(2));
        const content = quoteState(raw.slice(first + 1));
        if (type && marker === `> [!${type}]` && content?.name === 'block-quote')
            return { name: 'github-alert', meta: { type }, children: content.children };
    }
    if (!raw.endsWith(`\n${marker}`))
        return;
    const text = raw.slice(first + 1, -marker.length - 1);
    if (!text)
        return;
    if (kind === DOLLAR_MATH && (marker === '$' || marker === '$$'))
        return buildMathState(text);
    if (kind === FENCED_QUOTE && marker === '>>>' && isParagraph(text)) {
        return {
            name: 'block-quote',
            meta: { style: 'fenced' },
            children: [{ name: 'paragraph', text }],
        };
    }
}

function fenceState(raw: string, kind: number, trimCode: boolean): TState | undefined {
    const first = raw.indexOf('\n');
    const last = raw.lastIndexOf('\n');
    const fence = parseFenceLine(raw);
    if (!fence || first < 0 || raw[0] !== fence.fenceChar || !isFenceClose(raw.slice(last + 1), fence))
        return;
    const text = raw.slice(first + 1, last);
    // A same-length edit may have closed the block earlier. Avoid
    // splitting a large body into an array of lines to check for it.
    const marker = fence.fenceChar.repeat(fence.fenceLength);
    for (let at = text.indexOf(marker); at >= 0; at = text.indexOf(marker, at + marker.length)) {
        let start = at;
        while (start && text[start - 1] === ' ')
            start--;
        if (!start || text[start - 1] === '\n')
            return;
    }
    if (kind === MATH_FENCE)
        return fence.info.trim() === 'math' ? buildMathState(text, 'gfm') : undefined;
    return buildCodeState({
        raw,
        text,
        lang: fence.info,
        codeBlockStyle: 'fenced',
    }, trimCode);
}

function fromSpan(raw: string, kind: number, trimCode: boolean): TState | undefined {
    if (kind === QUOTE)
        return quoteState(raw);
    if (kind === LAZY_QUOTE && raw.startsWith('> ')) {
        const text = raw.replace(/^> /gm, '');
        if (isParagraph(text))
            return { name: 'block-quote', children: [{ name: 'paragraph', text }] };
    }
    if (kind === 0)
        return isParagraph(raw) ? { name: 'paragraph', text: raw } : undefined;
    if (kind <= 6 && isHeading(raw, kind))
        return buildHeadingState({ raw, headingStyle: 'atx', depth: kind });
    if (kind === SETEXT) {
        const line = raw.lastIndexOf('\n');
        const marker = /^ {0,3}(=+|-+) *$/.exec(raw.slice(line + 1));
        if (line > 0 && marker && !/^ {4}/.test(raw) && isParagraph(raw.slice(0, line)))
            return buildHeadingState({ raw, headingStyle: 'setext', depth: marker[1][0] === '=' ? 1 : 2 });
    }
    return sectionState(raw, kind, trimCode);
}

function sectionState(raw: string, kind: number, trimCode: boolean): TState | undefined {
    if (kind === MULTILINE_REFERENCE && raw.includes('\n') && !raw.includes('\n\n') && parseReferenceDefinition(raw))
        return { name: 'paragraph', text: raw };
    if (kind === RULE && /^ {0,3}(?:(?:- *){3,}|(?:_ *){3,}|(?:\* *){3,})$/.test(raw))
        return { name: 'thematic-break', text: raw };
    if (kind === INDENTED_CODE && raw.startsWith('    ') && !/\n(?!\n| {4})/.test(raw))
        return buildCodeState({ raw, text: raw.replace(/^ {4}/gm, ''), codeBlockStyle: 'indented' }, trimCode);
    if (kind === HTML && raw.startsWith('<') && raw.endsWith('>') && !raw.includes('\n\n')) {
        if (raw.startsWith('<!--')) {
            const body = raw.slice(4, -3);
            if (raw.length < 7 || !raw.endsWith('-->') || /[<>\n]|--|-$/.test(body))
                return;
        }
        return { name: 'html-block', text: raw };
    }
    if (kind === FENCE || kind === MATH_FENCE)
        return fenceState(raw, kind, trimCode);
    return extensionState(raw, kind);
}

function quotedChild(markdown: string, spans: Uint32Array, i: number, cursor: number, end: number, trimCode: boolean) {
    const start = spans[i];
    const stop = spans[i + 1];
    const kind = spans[i + 2];
    if (start !== cursor + 2 || start >= stop || stop > end || !markdown.startsWith('> ', cursor))
        return;
    if (isListKind(kind))
        return listStates(markdown, spans, i, '> ', trimCode);
    if (kind === LAZY_QUOTE && stop === end) {
        const paragraph = fromSpan(markdown.slice(cursor, stop), kind, false);
        if (paragraph?.name === 'block-quote')
            return { states: paragraph.children, next: i + 3, delimiter: '' };
    }
    if (kind === QUOTE) {
        const paragraph = quoteState(markdown.slice(cursor, stop));
        if (paragraph?.name === 'block-quote' && paragraph.children.length === 1)
            return { states: paragraph.children, next: i + 3, delimiter: '' };
    }
    if (kind >= 1 && kind <= 6) {
        const heading = fromSpan(markdown.slice(start, stop), kind, false);
        if (heading)
            return { states: [heading], next: i + 3, delimiter: '' };
    }
}

function interruptsParagraph(markdown: string, spans: Uint32Array, i: number) {
    return /^(?:[*+-]|1[.)]) [ \t]*[^ \t\n]/.test(markdown.slice(spans[i], spans[i + 1]));
}

function alertHeader(markdown: string, spans: Uint32Array, i: number) {
    const first = markdown.indexOf('\n', spans[i]);
    if (first < spans[i] || first >= spans[i + 1])
        return;
    const marker = markdown.slice(spans[i], first);
    const type = matchGithubAlertMarker(marker.slice(2));
    if (!type || marker !== `> [!${type}]`)
        return;
    const cursor = first + 1;
    if (markdown.startsWith('>\n', cursor))
        return { cursor: cursor + 2, meta: { type, blankLineAfterMarker: true } };
    // With no separator, a list must be able to interrupt the marker paragraph.
    if (isListKind(spans[i + 5]) && !interruptsParagraph(markdown, spans, i + 3))
        return;
    return { cursor, meta: { type } };
}

// The quote prefix is outside each child range. Keep source coordinates
// absolute when reading a list so its markers, wraps and blank lines can be
// checked against the same input as an unquoted list.
function quotedBlocks(markdown: string, spans: Uint32Array, i: number, trimCode: boolean) {
    let cursor = spans[i];
    const end = spans[i + 1];
    const children: TState[] = [];
    let state: TState = { name: 'block-quote', children };
    if (spans[i + 2] === ALERT_BLOCKS) {
        const header = alertHeader(markdown, spans, i);
        if (!header)
            return;
        cursor = header.cursor;
        state = { name: 'github-alert', meta: header.meta, children };
    }
    i += 3;
    let previousDelimiter = '';
    while (cursor < end) {
        const stop = spans[i + 1];
        const kind = spans[i + 2];
        const child = quotedChild(markdown, spans, i, cursor, end, trimCode);
        if (!child || (previousDelimiter && child.delimiter === previousDelimiter))
            return;
        previousDelimiter = child.delimiter;
        children.push(...child.states);
        i = child.next;
        if (stop === end)
            return { state, next: i };
        if (child.states[0]?.name === 'block-quote' || markdown[stop] !== '\n')
            return;
        const next = spans[i + 2];
        if (markdown.startsWith('\n>\n', stop)) {
            cursor = stop + 3;
            continue;
        }
        // With no blank line only a heading can end before a paragraph.
        // The same list delimiter must have been consumed by listStates.
        if ((next === QUOTE || next === LAZY_QUOTE) && !listBoundary(kind))
            return;
        if (isListKind(next) && kind === QUOTE && !interruptsParagraph(markdown, spans, i))
            return;
        cursor = stop + 1;
    }
}

function needsBlankLine(kind: number) {
    return kind >= QUOTE && kind !== MATH_FENCE;
}

function listBoundary(kind: number) {
    return (kind >= 1 && kind <= 6) || kind === RULE;
}

function minimumGap(previous: number, kind: number) {
    if (previous === TABLE && [QUOTE, LAZY_QUOTE, QUOTED_BLOCKS, ALERT, ALERT_BLOCKS].includes(kind))
        return 1;
    // List starts and changes of delimiter are checked in topLevelList.
    if (isListKind(kind) && (previous === 0 || listBoundary(previous) || isListKind(previous)))
        return 1;
    if ((isListKind(previous) || previous === QUOTE || previous === LAZY_QUOTE || previous === QUOTED_BLOCKS) && listBoundary(kind))
        return 1;
    // Active footnote definitions can interrupt a paragraph or immediately
    // follow another definition. Other containers still require a blank line.
    if (kind === FOOTNOTE && (previous === FOOTNOTE || !needsBlankLine(previous)))
        return 1;
    const adjacentParagraphs = !kind && !previous;
    return adjacentParagraphs || needsBlankLine(kind) || needsBlankLine(previous) ? 2 : 1;
}

// Reference definitions are ordinary, raw paragraphs. The existing
// transaction-aware collector owns all label resolution and caching.
function appendReferences(states: TState[], raw: string) {
    if (raw.includes('\0') || /[\t\r\u2028\u2029]/.test(raw))
        return false;
    for (const text of raw.split('\n')) {
        // Recheck the shape from isolated.rs even for a same-length edit.
        // String.length counts UTF-16 units, unlike a Unicode regex quantifier.
        const match = /^\[([\p{Alphabetic}\p{Number} .+_-]+)\]: +([\p{Alphabetic}\p{Number}._/+%?&=#~:-]+)(?: +(?:"[^"\\]*"|'[^'\\]*'))?$/u.exec(text);
        if (!match || match[1].length > 999 || match[1].startsWith(' ') || match[1].endsWith(' ') || !/[./#]/.test(match[2]))
            return false;
        states.push({ name: 'paragraph', text });
    }
    return true;
}

function validSpan(markdown: string, start: number, end: number, kind: number, cursor: number, previous: number) {
    return (kind !== FRONT_MATTER || start === 0)
        && start >= cursor && start < end && end <= markdown.length
        && (!cursor || start - cursor >= minimumGap(previous, kind))
        && onlyLineFeeds(markdown, cursor, start);
}

// A paragraph may be interrupted only by a nonempty bullet or a literal 1.
// Blank lines within one marker run are part of its loose list index.
function topLevelList(markdown: string, spans: Uint32Array, i: number, previousEnd: number, previous: number, delimiter: string, trimCode: boolean) {
    const adjacent = spans[i] === previousEnd + 1;
    if (adjacent && previous === 0 && !interruptsParagraph(markdown, spans, i))
        return;
    const list = listStates(markdown, spans, i, '', trimCode);
    if (isListKind(previous) && list?.delimiter === delimiter)
        return;
    return list;
}

// Never accept a partial index. All source outside the spans must be LFs.
export function stateFromBlockSpans(markdown: string, spans: Uint32Array, trimCode = false): TState[] | undefined {
    if (spans.length % 3)
        return;
    const states: TState[] = [];
    let cursor = 0;
    let previousKind = -1;
    let previousDelimiter = '';
    for (let i = 0; i < spans.length;) {
        const start = spans[i];
        const end = spans[i + 1];
        const kind = spans[i + 2];
        if (!validSpan(markdown, start, end, kind, cursor, previousKind))
            return;
        if (kind === REFERENCES) {
            if (!appendReferences(states, markdown.slice(start, end)))
                return;
            i += 3;
        }
        else if (kind === FOOTNOTE) {
            const note = footnoteState(markdown, spans, i);
            if (!note)
                return;
            states.push(note.state);
            i = note.next;
        }
        else if (kind === QUOTED_BLOCKS || kind === ALERT_BLOCKS) {
            const quote = quotedBlocks(markdown, spans, i, trimCode);
            if (!quote)
                return;
            states.push(quote.state);
            i = quote.next;
        }
        else if (isListKind(kind)) {
            const list = topLevelList(markdown, spans, i, cursor, previousKind, previousDelimiter, trimCode);
            if (!list)
                return;
            previousDelimiter = list.delimiter;
            states.push(...list.states);
            i = list.next;
        }
        else if (kind === TABLE) {
            const table = tableState(markdown, spans, i);
            if (!table)
                return;
            states.push(table.state);
            i = table.next;
        }
        else {
            const state = fromSpan(markdown.slice(start, end), kind, trimCode);
            if (!state)
                return;
            states.push(state);
            i += 3;
        }
        previousKind = kind;
        cursor = end;
    }
    return states.length && onlyLineFeeds(markdown, cursor, markdown.length) ? states : undefined;
}
