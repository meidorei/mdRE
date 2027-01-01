import type { Lexer, MarkedExtension, Tokens } from 'marked';
import { Tokenizer } from 'marked';
import { resumeQuotedList } from './fancyLists';

// GitLab's `BlockquoteFenceFilter` shape: `^>>>\ *\n…\n>>>\ *$`.
const RULE = /^>>>[ \t]*\n([\s\S]*?)\n>>>[ \t]*(?=\n|$)/;

interface IMultilineBlockquoteTokenizerThis {
    lexer: Lexer;
}
interface IMultilineBlockquoteRendererThis {
    parser?: { parse: (toks: Tokens.Generic[]) => string };
}

export interface IMultilineBlockquoteToken {
    type: 'multilineBlockquote';
    raw: string;
    text: string;
    tokens: Tokens.Generic[];
}

// Marked pads a lazy underline with four spaces so that reparsing the
// quote cannot promote it to a heading. Restore the original line after
// block recognition, before the deferred inline pass sees the padding.
function restoreLazyUnderline(lexer: Lexer, quote: Tokens.Blockquote) {
    if (!quote.text.includes('\n    '))
        return;
    const paragraph = quote.tokens.at(-1);
    const pending = lexer.inlineQueue.at(-1);
    if (paragraph?.type !== 'paragraph' || !pending || pending.tokens !== paragraph.tokens
        || pending.src !== paragraph.text || paragraph.raw !== paragraph.text || !quote.text.endsWith(paragraph.text)) {
        return;
    }
    const raw = quote.raw.split('\n');
    while (raw.at(-1) === '')
        raw.pop();
    const lines = paragraph.text.split('\n');
    const offset = raw.length - lines.length;
    if (offset < 0)
        return;
    let changed = false;
    for (let i = 1; i < lines.length; i++) {
        const source = raw[offset + i];
        if (/^ {0,3}(?:=+|--?)[ \t]*$/.test(source) && lines[i] === `    ${source.trimStart()}`) {
            lines[i] = source;
            changed = true;
        }
    }
    if (changed) {
        const text = lines.join('\n');
        quote.text = quote.text.slice(0, -paragraph.text.length) + text;
        paragraph.raw = text;
        paragraph.text = text;
        pending.src = text;
    }
}

export default function multilineBlockquoteExtension(enabled: boolean): MarkedExtension {
    return {
        tokenizer: {
            blockquote(src) {
                if (!this.rules.other.blockquoteStart.test(src))
                    return false;
                // A quote starts a new block context. Marked re-parses lists
                // on lazy continuations after restoring the outer state.
                // An outer item's text would reject a valid non-1 marker.
                const outer = this.lexer.state;
                this.lexer.state = { ...outer, top: true, lastToken: undefined };
                try {
                    const quote = Tokenizer.prototype.blockquote.call(this, src);
                    if (quote) {
                        restoreLazyUnderline(this.lexer, quote);
                        resumeQuotedList(this.lexer, quote);
                    }
                    return quote;
                }
                finally {
                    this.lexer.state = outer;
                }
            },
        },
        extensions: [
            {
                name: 'multilineBlockquote',
                level: 'block',
                start(src: string) {
                    // Marked calls this with `src.slice(1)`.
                    const m = /\n>>>[ \t]*(?:\n|$)/.exec(src);
                    return m ? m.index + 1 : undefined;
                },
                tokenizer(src: string): Tokens.Generic | undefined {
                    const match = RULE.exec(src);
                    if (!match)
                        return;

                    const [raw, text] = match;
                    // eslint-disable-next-line no-restricted-syntax
                    const { lexer } = this as unknown as IMultilineBlockquoteTokenizerThis;

                    // Keep disabled >>> fences literal so toggling the option later can recover their structure.
                    if (!enabled) {
                        return {
                            type: 'paragraph',
                            raw,
                            text: raw,
                            // Like an ordinary paragraph, leave an inline queue
                            // entry for definitions and indented continuations.
                            tokens: lexer.inline(raw),
                        };
                    }

                    return {
                        type: 'multilineBlockquote',
                        raw,
                        text,
                        tokens: lexer.blockTokens(text, []) as Tokens.Generic[],
                    };
                },
                renderer(token) {
                    if (token.type !== 'multilineBlockquote')
                        return false;
                    const t = token as IMultilineBlockquoteToken;
                    const { parser } = this as IMultilineBlockquoteRendererThis;
                    const inner = parser ? parser.parse(t.tokens) : '';

                    return `<blockquote>\n${inner}</blockquote>\n`;
                },
            },
        ],
    };
}
