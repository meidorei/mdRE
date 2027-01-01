import type { MyRE } from '../../myre';
import type { TState } from '../../state/types';
import type { Nullable } from '../../types';
import type Content from '../base/content';
import type TreeNode from '../base/treeNode';
import type { IConstructor, TBlockPath } from '../types';
import { BLOCK_DOM_PROPERTY } from '../../config';
import { normalizeReferenceLabel } from '../../inline/referenceLabel';
import { ChangeSource } from '../../types';
import { isHTMLElement, isMouseEvent } from '../../utils';
import logger from '../../utils/logger';
import Parent from '../base/parent';
import { insertTopLevelBlock, mountGroupedBlocks, removeTopLevelBlock, ungroupParagraphs } from './paragraphGroups';

const debug = logger('scrollpage:');

interface IBlurFocus {
    blur: Nullable<Content>;
    focus: Nullable<Content>;
}

export class ScrollPage extends Parent {
    private _blurFocus: IBlurFocus = { blur: null, focus: null };
    private _grouped = false;

    static override blockName = 'scrollpage';

    private static _registeredBlocks = new Map<string, IConstructor<Parent>>();

    static register(Block: IConstructor<TreeNode>) {
        const { blockName } = Block;
        this._registeredBlocks.set(blockName, Block as IConstructor<Parent>);
    }

    // Requires registerBlocks() during editor initialization; unknown names warn and cannot be created.
    static loadBlock(blockName: string): IConstructor<Parent> {
        const block = this._registeredBlocks.get(blockName);

        if (!block)
            debug.warn(`block:${blockName} is not existed.`);

        return block as IConstructor<Parent>;
    }

    static create(myRE: MyRE, state: TState[]) {
        const scrollPage = new ScrollPage(myRE);

        scrollPage._build(state);

        scrollPage.parent!.domNode!.appendChild(scrollPage.domNode!);

        return scrollPage;
    }

    override get path() {
        return [];
    }

    constructor(myRE: MyRE) {
        super(myRE);
        // myRE is not extends Parent, but it is the parent of scrollPage.
        // ScrollPage is the tree root; widening the base `TreeNode.parent`
        // declaration would ripple to every node, so spell out the boundary.
        // eslint-disable-next-line no-restricted-syntax
        this.parent = myRE as unknown as Parent;
        this.tagName = 'div';
        this.classList = ['mu-container'];

        this.createDomNode();
        this._listenDomEvent();
    }

    override getState() {
        debug.warn('You can never call `getState` in scrollPage');

        return {} as TState;
    }

    private _listenDomEvent() {
        const { eventCenter } = this.myRE;
        const { domNode } = this;

        eventCenter.attachDOMEvent(domNode!, 'click', this._clickHandler.bind(this));
    }

    updateState(state: TState[]) {
        const { myRE } = this;
        myRE.ui.hideAllFloatTools();
        this.empty();
        // Also discard any stray DOM left by native edits.
        if (this.domNode!.firstChild)
            this.domNode!.replaceChildren();
        this._grouped = false;
        this._build(state);
    }

    protected override mountChildren(children: readonly Parent[]) {
        if (this.myRE.options.groupParagraphs && children.length >= 1024) {
            mountGroupedBlocks(this.domNode!, children);
            this._grouped = true;
        }
        else {
            super.mountChildren(children);
        }
    }

    // Reparenting the composing leaf can make Chromium drop compositionend.
    // Keep the current DOM until commit/cancel and check the latest setting.
    ungroupIfDisabled() {
        if (!this._grouped || this.myRE.options.groupParagraphs || this.myRE.editor.isComposing)
            return;
        ungroupParagraphs(this.domNode!);
        this._grouped = false;
    }

    protected override insertElement(node: Parent, ref: HTMLElement | null) {
        insertTopLevelBlock(this.domNode!, node, ref);
    }

    override removeElement(node: HTMLElement) {
        removeTopLevelBlock(node);
    }

    private _build(state: TState[]) {
        const { myRE } = this;
        const children = myRE.editor.inlineEngine.buildDocument(() => state.map(block =>
            ScrollPage.loadBlock(block.name).create(myRE, block),
        ));
        this.appendChildren(children);
    }

    /** One undo step, preserving adjacent block instances; the caller restores the replacement's selection. */
    replaceBlock(block: Parent, states: TState[]): Parent[] {
        const { myRE } = this;
        return myRE.transact(() => {
            myRE.ui.hideAllFloatTools();
            const replacements = states.map(state => ScrollPage.loadBlock(state.name).create(myRE, state));
            for (const replacement of replacements)
                this.insertBefore(replacement, block);
            block.remove();
            return replacements;
        });
    }

    queryBlock(path: TBlockPath) {
        if (path.length === 0)
            return this;

        const p = path.shift() as number;
        const block = this.find(p) as Parent & { queryBlock: (p: TBlockPath) => Parent | Content | undefined };
        return block && path.length ? block.queryBlock(path) : block;
    }

    updateRefLinkAndImage(label: string) {
        // Labels match case-insensitively with whitespace runs collapsed
        // (CommonMark), and may contain regex metacharacters such as `c++`.
        const pattern = normalizeReferenceLabel(label)
            .split(' ')
            .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('\\s+');
        const reference = new RegExp(`\\[\\s*${pattern}\\s*\\]`, 'i');
        const matches = (text: string) => {
            const match = reference.exec(text);
            if (!match)
                return false;
            // While a label is being edited even an incomplete "[label]: url"
            // can look like a definition. Ignore only that leading marker.
            // A colon after a link or an image is ordinary punctuation.
            const end = match.index + match[0].length;
            if (text[end] !== ':' || match.index > 3 || text.slice(0, match.index).trim())
                return true;
            const rest = text.slice(end + 1);
            return !/^[ \t]*\S/.test(rest) || reference.test(rest);
        };

        this.breadthFirstTraverse((node) => {
            if (!node.isContent() || !node.text.includes('['))
                return;
            // RegExp /i cannot expand one character into several (ß → ss).
            // Keep the ordinary match cheap and fold only non-ASCII misses.
            const text = node.text;
            if (!matches(text) && (!/[\u0080-\uFFFF]/.test(text) || !matches(normalizeReferenceLabel(text))))
                return;
            // A literal [label] in a definition's URL or title is not a
            // reference. Updating that paragraph would refresh its label again.
            if (node.blockName === 'paragraph.content' && this.myRE.editor.inlineEngine.getLabelInfo(node).label)
                return;
            node.update();
        });
    }

    handleBlurFromContent(block: Content) {
        this._blurFocus.blur = block;
        requestAnimationFrame(this._updateActiveStatus);
    }

    handleFocusFromContent(block: Content) {
        this._blurFocus.focus = block;
        requestAnimationFrame(this._updateActiveStatus);
    }

    private _updateActiveStatus = () => {
        if (this.myRE.isReadOnly) {
            this._blurFocus = { blur: null, focus: null };
            return;
        }
        const { blur, focus } = this._blurFocus;

        if (blur == null && focus == null)
            return;

        let needBlurBlocks: Parent[] = [];
        let needFocusBlocks: Parent[] = [];
        let block;

        if (blur && focus) {
            needFocusBlocks = focus.getAncestors();
            block = blur.parent;
            while (block && block.isParent && block.isParent() && !needFocusBlocks.includes(block)) {
                needBlurBlocks.push(block);
                block = block.parent;
            }
        }
        else if (blur) {
            needBlurBlocks = blur.getAncestors();
        }
        else if (focus) {
            needFocusBlocks = focus.getAncestors();
        }

        if (needBlurBlocks.length) {
            needBlurBlocks.forEach((b) => {
                b.active = false;
            });
        }

        if (needFocusBlocks.length) {
            needFocusBlocks.forEach((b) => {
                b.active = true;
            });
        }

        this._blurFocus = {
            blur: null,
            focus: null,
        };
    };

    // Create a new paragraph if click the blank area in editor.
    private _clickHandler(event: Event) {
        if (this.myRE.isReadOnly)
            return;
        if (!isMouseEvent(event) || !isHTMLElement(event.target))
            return;

        const target = event.target;

        if (target[BLOCK_DOM_PROPERTY] === this) {
            const lastChild = this.lastChild as Parent;
            const lastContentBlock = lastChild.lastContentInDescendant()!;
            const { clientY } = event;
            const lastChildDom = lastChild.domNode;
            const { bottom } = lastChildDom!.getBoundingClientRect();

            if (clientY > bottom) {
                if (
                    lastChild.blockName === 'paragraph'
                    && lastContentBlock.text === ''
                ) {
                    lastContentBlock.setCursor(0, 0);
                }
                else {
                    const state = {
                        name: 'paragraph',
                        text: '',
                    };
                    const newNode = ScrollPage.loadBlock(state.name).create(
                        this.myRE,
                        state,
                    );
                    this.append(newNode, ChangeSource.User);
                    const cursorBlock = newNode.lastContentInDescendant();
                    cursorBlock.setCursor(0, 0, true);
                }
            }
        }
    }
}
