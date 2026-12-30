import { Lexer } from 'marked';

export interface IHtmlBlockBoundary {
    interruptsParagraph: boolean;
    endsWithoutBlankLine: boolean;
}

const PROBE = 'myre-block-boundary';

export function interruptsListText(html: string): boolean {
    // In a tight item Marked reads individual text lines, not a top-level
    // paragraph. Standalone inline tags can start an HTML block here.
    const list = Lexer.lex(`- ${PROBE}\n  ${html.replace(/\n/g, '\n  ')}\n`, { gfm: true })[0];
    const item = list.type === 'list' ? list.items[0] : undefined;
    return item?.tokens[0]?.type === 'text'
        && item.tokens[0].text === PROBE
        && item.tokens[1]?.type === 'html'
        && item.tokens[1].raw.trim() === html.trim();
}

/** Derive HTML boundaries from the same grammar as import, including edited HTML. */
export function getHtmlBlockBoundary(html: string): IHtmlBlockBoundary {
    const before = Lexer.lex(`${PROBE}\n${html}\n`, { gfm: true });
    const after = Lexer.lex(`${html}\n${PROBE}\n`, { gfm: true });
    const last = after[after.length - 1];

    return {
        interruptsParagraph: before[0]?.type === 'paragraph'
            && before[0].text === PROBE
            && before[1]?.type === 'html',
        endsWithoutBlankLine: after[0]?.type === 'html'
            && last?.type === 'paragraph'
            && last.text === PROBE,
    };
}
