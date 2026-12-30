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
                    if (quote)
                        resumeQuotedList(this.lexer, quote);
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
