import type Parent from '../base/parent';

// Keep one editable surface. Smaller sibling lists let the browser reuse
// layout outside the edited run without hiding or estimating any lines.
const groupSize = 96;
const groupClass = 'mu-paragraph-group';
const groups = new WeakSet<Node>();

function createGroup(root: HTMLElement): HTMLDivElement {
    const group = root.ownerDocument.createElement('div');
    group.className = groupClass;
    groups.add(group);
    return group;
}

export function mountGroupedBlocks(root: HTMLElement, blocks: readonly Parent[]): void {
    // Grouping short runs reduces layout work in heading-heavy documents.
    // Smaller documents get little typing benefit from the extra wrappers.
    const minimumGroupSize = blocks.length >= 2048 ? 8 : 16;
    const fragment = root.ownerDocument.createDocumentFragment();
    for (let i = 0; i < blocks.length;) {
        const start = i;
        while (i < blocks.length && i - start < groupSize && blocks[i].blockName === 'paragraph')
            i++;
        if (i === start) {
            fragment.appendChild(blocks[i++].domNode!);
            continue;
        }
        // Leave short runs and all non-paragraph blocks (especially TOC
        // headings and lists) as direct children of the document.
        const target = i - start < minimumGroupSize ? fragment : fragment.appendChild(createGroup(root));
        for (let j = start; j < i; j++)
            target.appendChild(blocks[j].domNode!);
    }
    root.appendChild(fragment);
}

export function insertTopLevelBlock(root: HTMLElement, block: Parent, ref: HTMLElement | null): void {
    const group = ref?.parentElement;
    const node = block.domNode!;
    if (!ref || !group || group.parentNode !== root || !groups.has(group)) {
        root.insertBefore(node, ref);
        return;
    }
    const paragraph = block.blockName === 'paragraph';
    if (paragraph) {
        // A paste keeps inserting before the same right-hand sibling. Once
        // split, fill the group on its left without moving the run again.
        const left = group.previousSibling;
        if (group.firstChild === ref && left instanceof HTMLElement && groups.has(left)) {
            const target = left.childElementCount < groupSize * 2 ? left : root.insertBefore(createGroup(root), group);
            target.appendChild(node);
            return;
        }
        if (group.childElementCount < groupSize * 2) {
            group.insertBefore(node, ref);
            return;
        }
    }
    // A paragraph can turn into a heading, list, etc. Split before its
    // reference, leaving the reference and its live caret in place.
    if (paragraph || group.firstChild !== ref) {
        const prefix = root.insertBefore(createGroup(root), group);
        while (group.firstChild && group.firstChild !== ref)
            prefix.appendChild(group.firstChild);
        if (paragraph) {
            prefix.appendChild(node);
            return;
        }
    }
    root.insertBefore(node, group);
}

export function removeTopLevelBlock(node: HTMLElement): void {
    const parent = node.parentElement;
    node.remove();
    if (parent && !parent.firstChild && groups.has(parent))
        parent.remove();
}

// Do not skip unrecognized nodes, including stray text in a group. The
// source-mode reuse check must reject a stale or browser-modified tree.
export function* topLevelNodes(root: HTMLElement) {
    for (let node = root.firstChild; node; node = node.nextSibling) {
        if (groups.has(node) && node instanceof HTMLElement && node.className === groupClass
            && node.attributes.length === 1 && node.firstChild) {
            for (let child: ChildNode | null = node.firstChild; child; child = child.nextSibling)
                yield child;
        }
        else {
            yield node;
        }
    }
}

// Dragging over whitespace or selecting all may put an endpoint between
// blocks. Map that boundary before moving the children and losing the group.
function flatBoundary(root: HTMLElement, node: Node, offset: number) {
    if (node !== root && !(node.parentNode === root && groups.has(node)))
        return { node, offset };
    const stop = node === root ? root.childNodes[offset] : node;
    let index = node === root ? 0 : offset;
    for (let child = root.firstChild; child && child !== stop; child = child.nextSibling)
        index += groups.has(child) ? child.childNodes.length : 1;
    return { node: root, offset: index };
}

/** A host switching to custom CSS may depend on direct-child selectors. */
export function ungroupParagraphs(root: HTMLElement): void {
    const selection = root.ownerDocument.getSelection();
    const anchor = selection?.anchorNode && flatBoundary(root, selection.anchorNode, selection.anchorOffset);
    const focus = selection?.focusNode && flatBoundary(root, selection.focusNode, selection.focusOffset);
    for (const group of Array.from(root.children)) {
        if (!groups.has(group))
            continue;
        while (group.firstChild)
            root.insertBefore(group.firstChild, group);
        group.remove();
    }
    if (selection && anchor && focus && root.contains(anchor.node) && root.contains(focus.node)
        && (selection.anchorNode !== anchor.node || selection.anchorOffset !== anchor.offset
            || selection.focusNode !== focus.node || selection.focusOffset !== focus.offset)) {
        selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
    }
}
