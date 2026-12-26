import type { TState } from './types';
import { parseFenceLine } from '../utils';
import { matchGithubAlertMarker } from '../utils/githubAlerts';
import frontMatter from '../utils/marked/frontMatter';
import { LIST, listStates, LOOSE_LIST, QUOTE, quoteState, TABLE, tableState } from './containerSpans';
import { buildCodeState, buildFrontMatterState, buildHeadingState, buildMathState } from './leafState';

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
    if (!fence || first < 0 || raw.slice(last + 1) !== fence.fenceChar.repeat(fence.fenceLength))
        return;
    const text = raw.slice(first + 1, last);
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
    if (kind === 0)
        return isParagraph(raw) ? { name: 'paragraph', text: raw } : undefined;
    if (kind <= 6 && isHeading(raw, kind))
        return buildHeadingState({ raw, headingStyle: 'atx', depth: kind });
    if (kind === SETEXT) {
        const line = raw.lastIndexOf('\n');
        const marker = raw.slice(line + 1);
        if (line > 0 && /^(?:=+|-+)$/.test(marker))
            return buildHeadingState({ raw, headingStyle: 'setext', depth: marker[0] === '=' ? 1 : 2 });
    }
    return sectionState(raw, kind, trimCode);
}

function sectionState(raw: string, kind: number, trimCode: boolean): TState | undefined {
    if (kind === RULE && /^ {0,3}(?:(?:- *){3,}|(?:_ *){3,}|(?:\* *){3,})$/.test(raw))
        return { name: 'thematic-break', text: raw };
    if (kind === INDENTED_CODE && raw.startsWith('    ') && !/\n(?!\n| {4})/.test(raw))
        return buildCodeState({ raw, text: raw.replace(/^ {4}/gm, ''), codeBlockStyle: 'indented' }, trimCode);
    if (kind === HTML && raw.startsWith('<') && raw.endsWith('>') && !raw.includes('\n\n'))
        return { name: 'html-block', text: raw };
    if (kind === FENCE || kind === MATH_FENCE)
        return fenceState(raw, kind, trimCode);
    return extensionState(raw, kind);
}

function needsBlankLine(kind: number) {
    return kind >= QUOTE && kind !== MATH_FENCE;
}

function minimumGap(previous: number, kind: number) {
    const adjacentParagraphs = !kind && !previous;
    return adjacentParagraphs || needsBlankLine(kind) || needsBlankLine(previous) ? 2 : 1;
}

// Reference definitions are ordinary, raw paragraphs. The existing
// transaction-aware collector owns all label resolution and caching.
function appendReferences(states: TState[], raw: string) {
    for (const text of raw.split('\n')) {
        if (!/^\[[\w-]{1,999}\]: https?:\/\/\S*$/.test(text))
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

// Never accept a partial index. All source outside the spans must be LFs.
export function stateFromBlockSpans(markdown: string, spans: Uint32Array, trimCode = false): TState[] | undefined {
    if (spans.length % 3)
        return;
    const states: TState[] = [];
    let cursor = 0;
    let previousKind = -1;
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
        else if (kind === LIST || kind === LOOSE_LIST) {
            const list = listStates(markdown, spans, i);
            if (!list)
                return;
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
