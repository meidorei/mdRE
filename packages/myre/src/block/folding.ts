import type { MyRE } from '../myre';
import type Parent from './base/parent';
import type TreeNode from './base/treeNode';
import type { IFoldableHeading } from './commonMark/atxHeading/foldSection';
import type { ScrollPage } from './scrollPage';
import type { TBlockPath } from './types';
import { CLASS_NAMES } from '../config';
import { headingLevel, hiddenByFoldedSections, isFoldableHeading } from './commonMark/atxHeading/foldSection';

// A stable tail keeps newly inserted content after a folded section visible.
const foldEnds = new WeakMap<IFoldableHeading, TreeNode>();
const foldedParents = new WeakSet<Parent>();
// Parent-owned snapshots avoid rescanning siblings for every skipped content block.
const hiddenBlocksByParent = new WeakMap<Parent, WeakSet<TreeNode>>();
const pendingVisibility = new WeakMap<MyRE, Set<Parent>>();

/** Transient view state tied to an unchanged document structure, independent of markdown and undo. */
export interface IHeadingFoldState {
    path: TBlockPath;
    /** Inclusive sibling index of the section's captured tail. */
    end: number;
}

/** Coalesce sibling scans during a synchronous rebuild, retaining individual block hooks. */
export function batchFoldVisibility(root: Parent, update: () => void): void {
    const { myRE } = root;
    if (pendingVisibility.has(myRE))
        return update();

    const pending = new Set<Parent>();
    pendingVisibility.set(myRE, pending);
    try {
        update();
    }
    finally {
        pendingVisibility.delete(myRE);
        for (const parent of pending)
            updateFoldVisibility(parent);
    }
}

// Selection and plugin callbacks may need the current view before a batch ends.
function flushFoldVisibility(parent: Parent): void {
    if (pendingVisibility.get(parent.myRE)?.delete(parent))
        updateFoldVisibility(parent);
}

export function getHeadingFoldState(root: Parent): IHeadingFoldState[] {
    const state: IHeadingFoldState[] = [];
    root.depthFirstTraverse((block) => {
        if (block.isParent() && isFoldableHeading(block) && block.folded && block.parent) {
            flushFoldVisibility(block.parent);
            state.push({
                path: block.path,
                end: block.parent.offset(foldEnds.get(block) ?? block),
            });
        }
    });
    return state;
}

export function setHeadingFoldState(root: ScrollPage, state: IHeadingFoldState[]): void {
    unfoldAllSections(root);
    batchFoldVisibility(root, () => {
        for (const { path, end } of state) {
            const block = root.queryBlock([...path]);
            if (!block || !isFoldableHeading(block) || !block.parent)
                continue;
            const tail = block.parent.find(end);
            if (tail)
                foldEnds.set(block, tail);
            block.toggleFold(true);
        }
    });
}

/** Recompute direct-child visibility; nested containers own their own folds. */
export function refreshFoldVisibility(parent: Parent, foldChanged = false): void {
    // Ordinary document edits need no sibling scan until a fold has been activated.
    if (!foldChanged && !foldedParents.has(parent))
        return;
    const pending = pendingVisibility.get(parent.myRE);
    if (pending)
        pending.add(parent);
    else
        updateFoldVisibility(parent);
}

function updateFoldVisibility(parent: Parent): void {
    if (parent.children.length === 0) {
        foldedParents.delete(parent);
        hiddenBlocksByParent.delete(parent);
        return;
    }
    const blocks = [...parent.children.iterator()];
    const indices = new Map(blocks.map((block, index) => [block, index]));
    const hidden = hiddenByFoldedSections(blocks.map((block, index) => {
        const level = headingLevel(block);
        if (!isFoldableHeading(block))
            return { blockName: block.blockName, level };
        if (!block.folded) {
            foldEnds.delete(block);
            return { blockName: block.blockName, level };
        }

        let end = foldEnds.get(block);
        if (!end) {
            end = block;
            for (let next = block.next; next; next = next.next) {
                const nextLevel = headingLevel(next);
                if (nextLevel !== undefined && nextLevel <= block.meta.level)
                    break;
                end = next;
            }
        }
        // Removed nodes retain their old prev link until they are inserted elsewhere.
        while (end !== block && end.parent !== parent)
            end = end.prev ?? block;
        foldEnds.set(block, end);
        return { blockName: block.blockName, level, folded: true, foldEnd: indices.get(end) ?? index };
    }));
    if (blocks.some(block => isFoldableHeading(block) && block.folded))
        foldedParents.add(parent);
    else
        foldedParents.delete(parent);
    hiddenBlocksByParent.set(parent, new WeakSet(blocks.filter((_, index) => hidden[index])));
    blocks.forEach((block, index) => {
        block.domNode?.classList.toggle(CLASS_NAMES.MU_FOLDED_CONTENT, hidden[index]);
    });
}

function getContainingFoldedHeadings(block: TreeNode): IFoldableHeading[] {
    const containing: IFoldableHeading[] = [];
    let target = block;
    while (target.parent && !target.isScrollPage) {
        flushFoldVisibility(target.parent);
        if (!foldedParents.has(target.parent)) {
            target = target.parent;
            continue;
        }
        const folded: IFoldableHeading[] = [];
        const siblings = [...target.parent.children.iterator()];
        const indices = new Map(siblings.map((sibling, index) => [sibling, index]));
        const targetIndex = indices.get(target)!;
        for (const sibling of siblings) {
            const level = headingLevel(sibling);
            if (level !== undefined) {
                while (folded.length && folded[folded.length - 1].meta.level >= level)
                    folded.pop();
            }
            if (sibling === target)
                break;
            if (isFoldableHeading(sibling) && sibling.folded) {
                const end = foldEnds.get(sibling);
                if (!end || (indices.get(end) ?? -1) >= targetIndex)
                    folded.push(sibling);
            }
        }
        containing.push(...folded);
        target = target.parent;
    }
    return containing;
}

/** Only a newly folded section containing a selection endpoint can displace the caret. */
export function foldHidesBlock(heading: Parent, block: TreeNode): boolean {
    const { parent } = heading;
    if (parent && pendingVisibility.get(heading.myRE)?.has(parent) && isFoldableHeading(heading)) {
        // A restore starts unfolded. Check the captured range before forcing a
        // full sibling refresh; current heading levels may shorten this range.
        const end = foldEnds.get(heading);
        if (end?.parent === parent) {
            let target = block;
            while (target.parent && target.parent !== parent && !target.isScrollPage)
                target = target.parent;
            if (target.parent !== parent || target === heading || end === heading)
                return false;
            for (let sibling = heading.next; sibling; sibling = sibling.next) {
                if (sibling === target)
                    break;
                if (sibling === end)
                    return false;
            }
        }
    }
    return isHiddenByFold(block);
}

/** Includes enclosing containers and the captured boundaries of folded sections. */
export function isHiddenByFold(block: TreeNode): boolean {
    let target = block;
    while (target.parent && !target.isScrollPage) {
        flushFoldVisibility(target.parent);
        if (hiddenBlocksByParent.get(target.parent)?.has(target))
            return true;
        target = target.parent;
    }
    return false;
}

/** Reveal a target without unfolding unrelated sections or the target heading itself. */
export function revealBlock(block: TreeNode): void {
    if (!isHiddenByFold(block))
        return;
    for (const heading of getContainingFoldedHeadings(block))
        heading.toggleFold(false);
}

/** Find-in-document exposes all content, including sections without a match. */
export function unfoldAllSections(root: Parent): void {
    batchFoldVisibility(root, () => {
        root.depthFirstTraverse((block) => {
            if (isFoldableHeading(block) && block.folded)
                block.toggleFold(false);
        });
    });
}
