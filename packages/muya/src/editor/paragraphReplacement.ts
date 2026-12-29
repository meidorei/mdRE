import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type { ScrollPage } from '../block/scrollPage';
import type { TSelectionState } from '../selection/types';
import type { IAtxHeadingState, TState } from '../state/types';
import type { Nullable } from '../types';
import { isFoldableHeading } from '../block/commonMark/atxHeading/foldSection';
import { topLevelNodes } from '../block/scrollPage/paragraphGroups';
import { CLASS_NAMES } from '../config';
import { isPlainTextSpan } from '../inline/renderer/text';

function plainParagraphContent(block: Parent): Content | undefined {
    const content = block.children.head;
    if (block.blockName === 'paragraph' && content?.isContent() && content.blockName === 'paragraph.content' && !content.next
        && !content.text.includes('[') && content.domNode && !content.domNode.hasAttribute('placeholder')
        && block.domNode?.firstChild === content.domNode && !content.domNode.nextSibling
        && isPlainTextSpan(content.domNode.firstChild, content.text)) {
        return content;
    }
}

function isMarker(node: ChildNode | null, className: string, text: string): node is HTMLSpanElement {
    return node instanceof HTMLSpanElement && node.className === `${className} ${CLASS_NAMES.MU_REMOVE}`
        && node.childNodes.length === 1 && node.firstChild?.nodeType === Node.TEXT_NODE && node.firstChild.nodeValue === text;
}

function hasHeadingControls(block: Parent, content: HTMLElement): boolean {
    const { attachments } = block;
    const copy = attachments.head?.domNode;
    const fold = attachments.tail?.domNode;
    return !!copy && !!fold && attachments.length === 2 && block.domNode?.firstChild === copy
        && copy.nextSibling === fold && fold.nextSibling === content && !content.nextSibling
        && !copy.classList.contains('mu-copy-success') && copy.dataset.copyFeedback === undefined
        && fold.getAttribute('aria-expanded') === 'true';
}

function hasHeadingText(node: HTMLElement, { text, meta: { level } }: IAtxHeadingState): boolean {
    if (!Number.isInteger(level) || level < 1 || level > 6 || text.includes('['))
        return false;
    const hashes = '#'.repeat(level);
    const marker = node.firstChild;
    if (!text.startsWith(`${hashes} `) || !isMarker(marker, CLASS_NAMES.MU_HIDE, hashes))
        return false;
    const space = marker.nextSibling;
    return isMarker(space, CLASS_NAMES.MU_HEADER_TIGHT_SPACE, ' ')
        && isPlainTextSpan(space.nextSibling, text.slice(level + 1));
}

// Retain a heading's stable slug and controls only when it still has the
// original, inactive markup: two attachments, hidden hashes, space and text.
function unchangedHeading(block: Parent, next: IAtxHeadingState): boolean {
    const { domNode, children } = block;
    if (!isFoldableHeading(block) || block.folded || block.active || block.meta.level !== next.meta.level
        || !domNode || domNode.tagName !== `H${next.meta.level}` || domNode.contains(document.activeElement)) {
        return false;
    }
    const content = children.head;
    if (!content?.isContent() || content.blockName !== 'atxheading.content' || content.next
        || !content.domNode || !hasHeadingControls(block, content.domNode) || content.text !== next.text) {
        return false;
    }
    return hasHeadingText(content.domNode, next);
}

function selectionTouches(selection: Nullable<TSelectionState>, index: number): boolean {
    if (!selection)
        return false;
    if (selection.kind !== 'text')
        return true;
    const start = selection.anchor.path[0];
    const end = selection.focus.path[0];
    if (typeof start !== 'number' || typeof end !== 'number')
        return true;
    return index >= Math.min(start, end) && index <= Math.max(start, end);
}

// Check the entire committed snapshot before touching the DOM. Native edits
// can reorder a paragraph or detach a still-valid span. The same check applies
// to the inverse history entry, with its own selection.
export function findParagraphReplacement(page: ScrollPage, state: TState[], selection: Nullable<TSelectionState>) {
    if (state.length < 2 || state.length !== page.children.length)
        return;
    const nodes = topLevelNodes(page.domNode!);
    let block = page.children.head;
    let replacement: { target: Content; text: string } | undefined;
    for (let i = 0; i < state.length; i++, block = block.next) {
        const next = state[i];
        if (!block?.isParent() || block.parent !== page || !block.domNode || nodes.next().value !== block.domNode)
            return;
        if (next.name === 'atx-heading') {
            if (selectionTouches(selection, i) || !unchangedHeading(block, next))
                return;
            continue;
        }
        if (next.name !== 'paragraph')
            return;
        const content = plainParagraphContent(block);
        if (!content)
            return;
        if (content.text !== next.text) {
            if (replacement || next.text.includes('['))
                return;
            replacement = { target: content, text: next.text };
        }
    }
    if (!block && nodes.next().done)
        return replacement;
}
