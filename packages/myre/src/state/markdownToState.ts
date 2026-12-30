import type { IBlockEndToken, TBlockToken } from '../utils/marked/types';
import type { TState } from './types';
import logger from '../utils/logger';
import { lexBlock } from '../utils/marked';
import { rustBlockSpans } from '../utils/rustText';
import { stateFromBlockSpans } from './blockSpans';
import { buildListItemState, buildListState, buildTableState } from './containerState';
import { buildCodeState, buildFrontMatterState, buildHeadingState, buildMathState } from './leafState';
import { isAnyListState } from './types';

const debug = logger('import markdown: ');

interface IMarkdownToStateOptions {
    footnote: boolean;
    texMathDollars: boolean;
    texMathGfm: boolean;
    texMathSingleBackslash: boolean;
    texMathDoubleBackslash: boolean;
    trimUnnecessaryCodeBlockEmptyLines: boolean;
    frontMatter: boolean;
    multilineBlockquote?: boolean;
    githubAlerts?: boolean;
    fancyLists?: boolean;
};

const DEFAULT_OPTIONS = {
    footnote: false,
    texMathDollars: true,
    texMathGfm: false,
    texMathSingleBackslash: false,
    texMathDoubleBackslash: false,
    trimUnnecessaryCodeBlockEmptyLines: false,
    frontMatter: true,
    multilineBlockquote: false,
};

// Container tokens push the parent stack; synthetic block-end tokens pop it.
const CONTAINER_TOKEN_TYPES = new Set([
    'block-end',
    'blockquote',
    'githubAlert',
    'multilineBlockquote',
    'list',
    'list_item',
    'footnote',
]);

// Read tokens from the tail. Shifting a large array for each paragraph and
// prepending children for each item both move the rest of the document.
function pushChildren(tokens: TBlockToken[], tokenType: IBlockEndToken['tokenType'], children: TBlockToken[]) {
    tokens.push({ type: 'block-end', tokenType });
    for (let i = children.length - 1; i >= 0; i--)
        tokens.push(children[i]);
}

// Marked trims the last list item and returns its trailing spaces in the
// following space token. Only the part before the first LF belongs to code.
function restoreListCodeSuffix(previous: TState | undefined, raw: string) {
    if (raw[0] !== ' ' || !previous || !isAnyListState(previous))
        return;
    let last = previous.children.at(-1)?.children.at(-1);
    while (last && isAnyListState(last))
        last = last.children.at(-1)?.children.at(-1);
    // The tab recovery pass may already have restored the complete line.
    if (last?.name === 'code-block' && last.meta.type === 'indented' && !/[ \t]$/.test(last.text))
        last.text += /^ +/.exec(raw)![0];
}

export class MarkdownToState {
    constructor(private _options: Partial<IMarkdownToStateOptions> = DEFAULT_OPTIONS) {}

    generate(markdown: string): TState[] {
        const spans = rustBlockSpans(markdown, this._options);
        if (spans) {
            const states = stateFromBlockSpans(markdown, spans, this._options.trimUnnecessaryCodeBlockEmptyLines);
            if (states)
                return states;
        }
        return this._convertMarkdownToState(markdown);
    }

    private _convertMarkdownToState(markdown: string): TState[] {
        const {
            footnote = false,
            texMathDollars = true,
            texMathGfm = false,
            texMathSingleBackslash = false,
            texMathDoubleBackslash = false,
            trimUnnecessaryCodeBlockEmptyLines = false,
            frontMatter = true,
            multilineBlockquote = false,
            githubAlerts = false,
            fancyLists = false,
        } = this._options;

        // Synthetic block-end markers make this stream wider than the lexer output.
        const tokens: TBlockToken[] = lexBlock(markdown, {
            footnote,
            texMathDollars,
            frontMatter,
            texMathGfm,
            texMathSingleBackslash,
            texMathDoubleBackslash,
            multilineBlockquote,
            githubAlerts,
            fancyLists,
        }).reverse();

        const states: TState[] = [];
        let token: TBlockToken | undefined;
        const parentList: TState[][] = [states];

        // eslint-disable-next-line no-cond-assign
        while ((token = tokens.pop())) {
            if (CONTAINER_TOKEN_TYPES.has(token.type))
                this._handleContainerToken(token, parentList, tokens);
            else
                this._handleLeafToken(token, parentList, tokens, trimUnnecessaryCodeBlockEmptyLines);
        }

        return states.length ? states : [{ name: 'paragraph', text: '' }];
    }

    private _handleContainerToken(
        token: TBlockToken,
        parentList: TState[][],
        tokens: TBlockToken[],
    ) {
        let state: TState;
        switch (token.type) {
            case 'block-end': {
                // Fix #1735 the blockquote maybe empty. like bellow:
                // >
                // bar
                if (
                    parentList[0].length === 0
                    && (
                        token.tokenType === 'blockquote'
                        || token.tokenType === 'multilineBlockquote'
                        || token.tokenType === 'list-item'
                    )
                ) {
                    state = {
                        name: 'paragraph' as const,
                        text: '',
                    };
                    parentList[0].push(state);
                }
                parentList.shift();
                break;
            }

            case 'githubAlert': {
                state = { name: 'github-alert', meta: token.meta, children: [] };
                parentList[0].push(state);
                parentList.unshift(state.children);
                pushChildren(tokens, 'githubAlert', token.tokens as TBlockToken[]);
                break;
            }

            case 'blockquote': {
                state = {
                    name: 'block-quote' as const,
                    children: [],
                };
                parentList[0].push(state);
                parentList.unshift(state.children);
                pushChildren(tokens, 'blockquote', token.tokens as TBlockToken[]);
                break;
            }

            case 'multilineBlockquote': {
                state = {
                    name: 'block-quote' as const,
                    meta: { style: 'fenced' as const },
                    children: [],
                };
                parentList[0].push(state);
                parentList.unshift(state.children);
                pushChildren(tokens, 'multilineBlockquote', token.tokens as TBlockToken[]);
                break;
            }

            case 'list': {
                state = buildListState(token);
                parentList[0].push(state);
                parentList.unshift(state.children);
                pushChildren(tokens, 'list', token.items as TBlockToken[]);
                break;
            }

            case 'list_item': {
                state = buildListItemState(token);
                parentList[0].push(state);
                parentList.unshift(state.children);
                pushChildren(tokens, 'list-item', token.tokens as TBlockToken[]);
                break;
            }

            case 'footnote': {
                // Footnote tokens contain nested block tokens; traverse them as container children.
                const { identifier } = token;
                state = {
                    name: 'footnote' as const,
                    meta: { identifier },
                    children: [],
                };
                parentList[0].push(state);
                parentList.unshift(state.children);
                pushChildren(tokens, 'footnote', token.tokens as TBlockToken[]);
                break;
            }
        }
    }

    private _handleLeafToken(
        token: TBlockToken,
        parentList: TState[][],
        tokens: TBlockToken[],
        trimUnnecessaryCodeBlockEmptyLines: boolean,
    ) {
        let state: TState;
        let value: string;
        switch (token.type) {
            case 'frontmatter': {
                const { lang, style, text } = token;
                parentList[0].push(buildFrontMatterState(lang, style, text));
                break;
            }

            case 'hr': {
                state = {
                    name: 'thematic-break' as const,
                    text: token.raw.replace(/\n+$/, ''),
                };

                parentList[0].push(state);
                break;
            }

            case 'heading': {
                parentList[0].push(buildHeadingState(token));
                break;
            }

            case 'code': {
                parentList[0].push(buildCodeState(token, trimUnnecessaryCodeBlockEmptyLines));
                break;
            }

            case 'table': {
                parentList[0].push(buildTableState(token));
                break;
            }

            case 'html': {
                const text = token.text.trim();
                const isSingleImage = /^<img[^<>]+>$/.test(text);
                if (isSingleImage) {
                    state = {
                        name: 'paragraph' as const,
                        text,
                    };
                    parentList[0].push(state);
                }
                else {
                    state = {
                        name: 'html-block' as const,
                        text,
                    };
                    parentList[0].push(state);
                }
                break;
            }

            case 'multiplemath': {
                parentList[0].push(buildMathState(token.text, token.mathStyle));
                break;
            }

            case 'text': {
                value = token.text;
                while (tokens.at(-1)?.type === 'text') {
                    const next = tokens.pop() as Extract<TBlockToken, { type: 'text' }>;
                    value += `\n${next.text}`;
                }
                state = {
                    name: 'paragraph',
                    text: value,
                };
                parentList[0].push(state);
                break;
            }

            case 'paragraph': {
                value = token.text;
                state = {
                    name: 'paragraph' as const,
                    text: value,
                };
                parentList[0].push(state);
                break;
            }

            case 'space': {
                restoreListCodeSuffix(parentList[0].at(-1), token.raw);
                break;
            }

            case 'def': {
                // Keep reference definitions as raw paragraph text for rendering and lossless Markdown round-trips.
                state = {
                    name: 'paragraph' as const,
                    text: token.raw.replace(/\n+$/, ''),
                };
                parentList[0].push(state);
                break;
            }

            default:
                debug.warn(`Unknown type ${token.type}`);
                break;
        }
    }
}
