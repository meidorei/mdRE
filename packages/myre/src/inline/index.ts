import type Format from '../block/base/format';
import type { MyRE } from '../myre';
import type { IRenderCursor } from '../selection/types';
import type { IParagraphState } from '../state/types';
import type { IHighlight, Labels, Token } from './model/types';
import type { IInlineFeatures } from './parser/types';
import { prepareReadingLinks } from '../editor/readOnly';
import logger from '../utils/logger';
import { tokenizer } from './lexer';
import { tokenEvents } from './model/traversal';
import { INLINE_FEATURE_KEYS, resolveInlineFeatures } from './parser/features';
import { profileForBlock } from './parser/profiles';
import { getReferenceDefinition, ReferenceDefinitionIndex } from './referenceDefinitions';
import Renderer from './renderer';
import { renderPlainText } from './renderer/text';
import { ImageMounts } from './resources/imageMounts';

const debug = logger('inlineEngine:');
const noReferences: Labels = new Map();

// Defer Markdown decisions to the lexer. Trimmed whitespace uses a second
// span, and the HTML parser normalizes CR and NUL characters.
function isPlainText(tokens: Token[], text: string, highlights: IHighlight[]): boolean {
    return !highlights.length && tokens.length === 1 && tokens[0].type === 'text'
        && tokens[0].content === text && !text.includes('\r') && !text.includes('\0');
}

// These tokens render only their own text and static markers. Resource
// mounts, reference resolution, links, math and interactive elements must
// always go through their individual render calls (including nested ones).
function isStaticText(tokens: Token[]): boolean {
    for (const { token } of tokenEvents(tokens)) {
        if (token.type !== 'text' && token.type !== 'strong' && token.type !== 'em'
            && token.type !== 'del' && token.type !== 'mark') {
            return false;
        }
    }
    return true;
}

class InlineEngine {
    // null means the lexer identified the entire source as plain text.
    private _initialMarkup?: Map<string, string | null>;
    private _documentFeatures?: IInlineFeatures;

    // A lookup (e.g. paste over a link) can follow a commit with no heading
    // or inline repaint. Read the candidate's cached index in that case too.
    get labels(): Labels {
        return this.collectReferenceDefinitions();
    }

    public renderer: Renderer;
    private _references = new ReferenceDefinitionIndex();

    constructor(public myRE: MyRE) {
        this.renderer = new Renderer(() => {
            const selected = myRE.editor.selection?.image;
            return {
                root: myRE.domNode,
                readOnly: myRE.isReadOnly,
                softNewlineAsSpace: myRE.options.softNewlineAsSpace,
                references: this.labels,
                selectedImage: selected ? { block: selected.block, range: { ...selected.imageInfo.token.range } } : null,
                translate: text => myRE.i18n.t(text),
            };
        }, new ImageMounts(myRE.domNode));
    }

    private _tokenizer(block: Format, highlights: IHighlight[]) {
        const { options } = this.myRE;
        const { text } = block;
        // Only a bracket opener can consult the reference index. Reading it
        // while pasting plain text would preview each unfinished edit.
        const labels = text.includes('[') ? this.labels : noReferences;

        return tokenizer(text, { profile: profileForBlock(block.blockName), labels, options, highlights });
    }

    /** Invalidates pending and completed loads before repainting all image occurrences. */
    invalidateImageCache() {
        this.renderer.invalidateImages();

        const { scrollPage } = this.myRE.editor;
        if (!scrollPage)
            return;

        scrollPage.breadthFirstTraverse((node) => {
            if (node.isContent())
                node.update();
        });
    }

    setImagePreview(src: string, preview: string): void {
        this.renderer.images.setPreview(src, preview);
    }

    dispose(): void {
        this.renderer.dispose();
    }

    get canReusePlainText(): boolean {
        const features = this._documentFeatures;
        return !!features && INLINE_FEATURE_KEYS.every(key => features[key] === this.myRE.options[key]);
    }

    // setOptions may defer a repaint. A later change back to the original
    // options does not guarantee that every intervening edit used them.
    invalidateChangedFeatures(): void {
        if (!this.canReusePlainText)
            this._documentFeatures = undefined;
    }

    /** Share markup only during one synchronous construction of the block tree. */
    buildDocument<T>(build: () => T): T {
        const previous = this._initialMarkup;
        this._initialMarkup = new Map();
        try {
            const features = resolveInlineFeatures(this.myRE.options);
            const result = build();
            this._documentFeatures = features;
            return result;
        }
        finally {
            this._initialMarkup = previous;
        }
    }

    private get _canKeepTextNode() {
        const { editor } = this.myRE;
        return editor.isUpdating && !editor.isComposing;
    }

    patch(block: Format, cursor?: IRenderCursor, highlights: IHighlight[] = []) {
        const { domNode, text } = block;
        if (block.isParent())
            debug.error('Patch can only handle content block');

        const cache = !cursor && !highlights.length && text.length <= 512 ? this._initialMarkup : undefined;
        const key = cache ? `${block.blockName}:${text}` : '';
        const markup = cache?.get(key);
        const canCache = cache && cache.size < 1024;
        if (markup === null)
            return renderPlainText(domNode!, text);
        if (markup !== undefined) {
            domNode!.innerHTML = markup;
            return;
        }

        const tokens = this._tokenizer(block, highlights);
        if (isPlainText(tokens, text, highlights)) {
            if (canCache)
                cache.set(key, null);
            return renderPlainText(domNode!, text, this._canKeepTextNode);
        }
        const renderCursor = !this.myRE.isReadOnly && cursor?.block === block ? cursor : {};
        const html = this.renderer.output(tokens, block, renderCursor);
        if (canCache && html.length <= 3072 && isStaticText(tokens))
            cache.set(key, html);
        domNode!.innerHTML = html;

        if (this.myRE.isReadOnly)
            prepareReadingLinks(domNode!);
    }

    collectReferenceDefinitions(): Labels {
        return this._references.collect(this.myRE.editor.transactions.candidateState, state => this.getLabelInfo(state));
    }

    getLabelInfo(blockOrState: Pick<IParagraphState, 'text'>) {
        return getReferenceDefinition(blockOrState);
    }
}

export default InlineEngine;
