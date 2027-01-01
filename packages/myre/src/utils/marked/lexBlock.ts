import type { Token, TokenizerStartFunction, TokensList } from 'marked';
import type { IFrontmatterToken, ILexOption, TLexedToken } from './types';
import { Lexer, Marked, Tokenizer } from 'marked';
import compatibleTaskList from './compatibleTaskList';
import fancyListsExtension, { endListItemsAtFancyMarkers } from './extensions/fancyLists';
import footnoteExtension from './extensions/footnote';
import githubAlertsExtension, { normalizeGithubAlertTokens } from './extensions/githubAlerts';
import longBlocks from './extensions/longBlocks';
import mathExtension, { doubleBackslashMathExtension, gfmMathExtension, singleBackslashMathExtension } from './extensions/math';
import multilineBlockquoteExtension from './extensions/multilineBlockquote';
import referenceDefinitionTabs from './extensions/referenceDefinitionTabs';
import fm from './frontMatter';
import { DEFAULT_OPTIONS } from './options';
import { restoreCodeTabs } from './restoreCodeTabs';
import walkTokens from './walkTokens';

// This lexer stops at blockTokens(). MyRE parses inline content separately,
// so the deferred inline queue is never drained. Keep the last two entries
// for Marked's text merges (pop the new one, update the previous one).
// Otherwise each checkbox walks the pending queue backwards, which makes
// a large task list quadratic. HTML and clipboard use the full Marked lexer.
class BlockLexer extends Lexer {
    override inline(src: string, tokens?: Token[]) {
        if (this.inlineQueue.length === 2)
            this.inlineQueue.shift();
        return super.inline(src, tokens);
    }
}

// A dash-only rule is normally a Setext underline. In a tight list, text
// such as a standalone autolink can instead end just before the rule.
// Probe only this ambiguous pair, using the same mode as a list item.
export function listTextBeforeRule(text: string, rule: string): boolean {
    const lexer = new BlockLexer(new Marked(referenceDefinitionTabs(), longBlocks()).defaults);
    lexer.state.top = false;
    const tokens = lexer.blockTokens(`${text}\n${rule}\n`);
    return tokens.length === 2 && tokens[0].type === 'text'
        && tokens[0].text === text && tokens[1].type === 'hr';
}

// Avoid wrapping the lexer for short documents and short child fragments.
const MIN_HINT_CACHE_LENGTH = 4096;

// Marked asks the block extensions where to interrupt a paragraph. Each
// call sees a shorter suffix of the same source. Our three hints (dollar
// math, >>> and footnotes) all search for a marker following a newline.
// Remember the distance from the end, in UTF-16 units. Once the marker or
// its leading newline is consumed, the next search must run again.
function nextBlockStart(find: TokenizerStartFunction): TokenizerStartFunction {
    let remaining: number | undefined;
    return function (src) {
        if (remaining === -1)
            return;
        if (remaining !== undefined && src.length > remaining)
            return src.length - remaining;
        const start = find.call(this, src);
        remaining = typeof start === 'number' && start >= 0 ? src.length - start : -1;
        return start;
    };
}

function lexDocument(lexer: Lexer, source: string) {
    const extensions = lexer.options.extensions;
    const starts = extensions?.startBlock;
    if (!extensions || !starts?.length || source.length < MIN_HINT_CACHE_LENGTH)
        return lexer.blockTokens(source);

    // Nested lists, notes and quotes use the same lexer but different input.
    // Scope every lookup to one blockTokens call, including lazy re-parses.
    const hooks = extensions;
    const original = starts;
    const blockTokens = lexer.blockTokens;
    const tokenize = blockTokens.bind(lexer);
    function scoped(src: string, tokens?: Token[], clipped?: boolean): Token[];
    function scoped(src: string, tokens?: TokensList, clipped?: boolean): TokensList;
    function scoped(src: string, tokens?: Token[], clipped?: boolean) {
        const outer = hooks.startBlock;
        hooks.startBlock = src.length < MIN_HINT_CACHE_LENGTH ? original : original.map(nextBlockStart);
        try {
            return tokenize(src, tokens, clipped);
        }
        finally {
            hooks.startBlock = outer;
        }
    }
    lexer.blockTokens = scoped;
    try {
        return scoped(source);
    }
    finally {
        lexer.blockTokens = blockTokens;
    }
}

export function lexBlock(
    src: string,
    options: ILexOption = DEFAULT_OPTIONS,
): TLexedToken[] {
    options = Object.assign({}, DEFAULT_OPTIONS, options);
    const { texMathDollars, texMathGfm, texMathSingleBackslash, texMathDoubleBackslash, frontMatter, footnote, multilineBlockquote, fancyLists } = options;
    let tokens: (Token | IFrontmatterToken)[] = [];

    // Per-call Marked instances prevent enabled extensions leaking into later calls.
    const m = new Marked(referenceDefinitionTabs(), longBlocks());

    if (texMathDollars) {
        m.use(
            mathExtension({
                throwOnError: false,
                useKatexRender: false,
            }),
        );
    }

    if (texMathGfm) {
        m.use(
            gfmMathExtension({
                throwOnError: false,
                useKatexRender: false,
            }),
        );
    }

    if (texMathSingleBackslash) {
        m.use(
            singleBackslashMathExtension({
                throwOnError: false,
                useKatexRender: false,
            }),
        );
    }

    if (texMathDoubleBackslash) {
        m.use(
            doubleBackslashMathExtension({
                throwOnError: false,
                useKatexRender: false,
            }),
        );
    }

    if (footnote) {
        m.use(footnoteExtension());
    }

    m.use(multilineBlockquoteExtension(multilineBlockquote === true));
    // Preserve a folded code line's source only in the editable document.
    // HTML and clipboard rendering use Marked's normal whitespace rules.
    m.use({
        tokenizer: {
            code(src) {
                const previous = this.lexer.state.lastToken;
                if (previous?.type !== 'paragraph' && previous?.type !== 'text')
                    return false;
                const code = Tokenizer.prototype.code.call(this, src);
                if (code)
                    code.text = code.raw.replace(/\n+$/, '');
                return code;
            },
        },
    });

    if (fancyLists)
        m.use(fancyListsExtension());

    if (frontMatter) {
        const { token, src: newSrc } = fm(src);
        if (token) {
            tokens.push(token);
            src = newSrc;
        }
    }

    // Lexer must receive this instance’s defaults to see its registered extensions.
    m.use(githubAlertsExtension(options.githubAlerts === true));
    const lexer = new BlockLexer(m.defaults);
    if (fancyLists)
        endListItemsAtFancyMarkers(lexer);
    const parsed = lexDocument(lexer, src);
    if (src.includes('\t'))
        restoreCodeTabs(parsed, src);
    // Spreading large documents into a single call exceeds the JS argument limit.
    for (const token of parsed)
        tokens.push(token);
    tokens = compatibleTaskList(tokens as Token[]);
    if (options.githubAlerts)
        normalizeGithubAlertTokens(tokens as Token[], lexer);
    m.walkTokens(tokens as Token[], walkTokens(options));

    // walkTokens and compatibleTaskList populate MyRE fields absent from marked’s declared token types.
    return tokens as TLexedToken[];
}
