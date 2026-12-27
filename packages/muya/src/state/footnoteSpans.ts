import type { TState } from './types';

// Matches rust/src/blocks/footnotes.rs. The definition owns its identifier
// and all following paragraph spans up to the end of the indexed source.
export const FOOTNOTE = 23;
const LABEL = 24;
const BODY = 25;

export function footnoteState(markdown: string, spans: Uint32Array, i: number) {
    const start = spans[i];
    const end = spans[i + 1];
    const label = spans[i + 3];
    const stop = spans[i + 4];
    if (spans[i + 5] !== LABEL || label !== start + 2 || label >= stop || stop + 2 > end
        || !markdown.startsWith('[^', start) || !markdown.startsWith(']:', stop)) {
        return;
    }
    const identifier = markdown.slice(label, stop);
    if (/[\s^[\]\\]/.test(identifier))
        return;

    const children: TState[] = [];
    let cursor = stop + 2;
    i += 6;
    // Spaces after the colon are outside the body, even for an empty note.
    while (cursor < end && markdown[cursor] === ' ')
        cursor++;
    while (cursor < end) {
        const from = spans[i];
        const to = spans[i + 1];
        if (spans[i + 2] !== BODY || from < cursor || from >= to || to > end)
            return;
        const gap = markdown.slice(cursor, from);
        if (children.length ? gap !== '\n\n    ' : !/^(?:\n|\n?\n {4})?$/.test(gap))
            return;
        const raw = markdown.slice(from, to);
        if (raw.startsWith('\n') || raw.endsWith('\n') || raw.includes('\n\n'))
            return;
        children.push({ name: 'paragraph', text: raw.replace(/\n {4}/g, '\n') });
        i += 3;
        cursor = to;
    }
    const state: TState = { name: 'footnote', meta: { identifier }, children };
    return { state, next: i };
}
