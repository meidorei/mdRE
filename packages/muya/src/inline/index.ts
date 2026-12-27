import type Format from '../block/base/format';
import type { Muya } from '../muya';
import type { IRenderCursor } from '../selection/types';
import type { IParagraphState } from '../state/types';
import type { IHighlight, Labels, Token } from './model/types';
import { prepareReadingLinks } from '../editor/readOnly';
import logger from '../utils/logger';
import { tokenizer } from './lexer';
import { tokenEvents } from './model/traversal';
import { profileForBlock } from './parser/profiles';
import { getReferenceDefinition, ReferenceDefinitionIndex } from './referenceDefinitions';
import Renderer from './renderer';
import { ImageMounts } from './resources/imageMounts';

const debug = logger('inlineEngine:');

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
    private _initialMarkup?: Map<string, string>;

    // A lookup (e.g. paste over a link) can follow a commit with no heading
    // or inline repaint. Read the candidate's cached index in that case too.
    get labels(): Labels {
        return this.collectReferenceDefinitions();
    }

    public renderer: Renderer;
    private _references = new ReferenceDefinitionIndex();

    constructor(public muya: Muya) {
        this.renderer = new Renderer(() => {
            const selected = muya.editor.selection?.image;
            return {
                root: muya.domNode,
                readOnly: muya.isReadOnly,
                softNewlineAsSpace: muya.options.softNewlineAsSpace,
                references: this.labels,
                selectedImage: selected ? { block: selected.block, range: { ...selected.imageInfo.token.range } } : null,
                translate: text => muya.i18n.t(text),
            };
        }, new ImageMounts(muya.domNode));
    }

    private _tokenizer(block: Format, highlights: IHighlight[]) {
        const { options } = this.muya;
        const { text } = block;
        const { labels } = this;

        return tokenizer(text, { profile: profileForBlock(block.blockName), labels, options, highlights });
    }

    /** Invalidates pending and completed loads before repainting all image occurrences. */
    invalidateImageCache() {
        this.renderer.invalidateImages();

        const { scrollPage } = this.muya.editor;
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

    /** Share markup only during one synchronous construction of the block tree. */
    buildDocument<T>(build: () => T): T {
        const previous = this._initialMarkup;
        this._initialMarkup = new Map();
        try {
            return build();
        }
        finally {
            this._initialMarkup = previous;
        }
    }

    patch(block: Format, cursor?: IRenderCursor, highlights: IHighlight[] = []) {
        const { domNode } = block;
        if (block.isParent())
            debug.error('Patch can only handle content block');

        const cache = !cursor && !highlights.length && block.text.length <= 512 ? this._initialMarkup : undefined;
        const key = cache ? `${block.blockName}:${block.text}` : '';
        const markup = cache?.get(key);
        if (markup !== undefined) {
            domNode!.innerHTML = markup;
            return;
        }

        const tokens = this._tokenizer(block, highlights);
        const renderCursor = !this.muya.isReadOnly && cursor?.block === block ? cursor : {};
        const html = this.renderer.output(tokens, block, renderCursor);
        if (cache && cache.size < 1024 && html.length <= 3072 && isStaticText(tokens))
            cache.set(key, html);
        domNode!.innerHTML = html;

        if (this.muya.isReadOnly)
            prepareReadingLinks(domNode!);
    }

    collectReferenceDefinitions(): Labels {
        return this._references.collect(this.muya.editor.transactions.candidateState, state => this.getLabelInfo(state));
    }

    getLabelInfo(blockOrState: Pick<IParagraphState, 'text'>) {
        return getReferenceDefinition(blockOrState);
    }
}

export default InlineEngine;
