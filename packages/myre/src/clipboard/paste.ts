import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type TreeNode from '../block/base/treeNode';
import type { MyRE } from '../myre';
import type { IResolvedTextSelection } from '../selection/types';
import type { TState } from '../state/types';
import type { Nullable } from '../types';
import type { IClipboardImage } from './image';
import type Clipboard from './index';
import CodeBlockContent from '../block/content/codeBlockContent';
import LangInputContent from '../block/content/langInputContent';
import { batchFoldVisibility } from '../block/folding';
import { ScrollPage } from '../block/scrollPage';
import { parseInline } from '../inline/parser/lexer';
import { SelectionDirection, SelectionType } from '../selection/types';
import { atxHeadingBody, splitAtxHeading } from '../state/headings';
import HtmlToMarkdown from '../state/htmlToMarkdown';
import { MarkdownToState } from '../state/markdownToState';
import { isAnyListState, isParagraphState, markdownListMarker } from '../state/types';
import { ChangeSource } from '../types';
import { getClipboardImageFile, getCopyTextType, isHttpUrl, isStandaloneTableHtml, normalizePastedHTML } from '../utils/paste';
import { pasteClipboardImage, readClipboardImage } from './image';
import { hasMarkdownSource } from './markdownSource';
import { mergePasteIntoHeading } from './mergePasteIntoHeading';
import { insertImageSrc, insertImageText, replaceImageAt, resolveImageSrc } from './pasteImage';
import { getUrlPaste, pasteUrl } from './pasteUrl';
import { PasteType } from './types';

// Selection and target captured before any block mutation.
interface IPasteContext {
    anchorBlock: Content;
    wrapperBlock: Nullable<Parent>;
    originWrapperBlock: Nullable<Parent>;
    start: { offset: number };
    end: { offset: number };
    content: string;
}

function isSingleCellSelected(clipboard: Clipboard): boolean {
    const state = clipboard.selection.table.getStateForCopy();
    if (state == null)
        return false;

    return state.children.length === 1 && state.children[0].children.length === 1;
}

function lastLeafState(state: TState): Nullable<{ text: string }> {
    const node = state as { children?: TState[]; text?: string };
    if (Array.isArray(node.children) && node.children.length > 0)
        return lastLeafState(node.children[node.children.length - 1]);

    return typeof node.text === 'string' ? (node as { text: string }) : null;
}

// Return the caret offset before the anchor's trailing text is appended.
function sewTail(states: TState[], tail: string): number {
    const leaf = lastLeafState(states[states.length - 1]);
    if (leaf == null)
        return 0;

    const offset = leaf.text.length;
    if (tail.length > 0)
        leaf.text += tail;

    return offset;
}

function insertStatesAfter(
    myRE: MyRE,
    wrapperBlock: Nullable<Parent>,
    states: TState[],
): Nullable<Parent> {
    let last = wrapperBlock;
    const mount = (state: TState, source: ChangeSource) => {
        const block = ScrollPage.loadBlock(state.name).create(myRE, state);
        last?.parent?.insertAfter(block, last, source);
        last = block;
    };
    for (let i = 0; i < states.length;) {
        if (!last?.parent || !isParagraphState(states[i])) {
            mount(states[i++], ChangeSource.User);
            continue;
        }

        // Paragraph states already contain the final text (including the sewn
        // tail). Publish the whole run to the transaction before rendering so
        // links can see later definitions without previewing every prefix.
        const parent = last.parent;
        const offset = parent.offset(last);
        if (offset < 0)
            throw new Error('Detached paste anchor');
        let end = i + 1;
        while (end < states.length && isParagraphState(states[end]))
            end++;
        const paragraphs = states.slice(i, end);
        myRE.editor.transactions.insertOperations(parent.path, offset + 1, paragraphs);
        batchFoldVisibility(parent, () => {
            for (const paragraph of paragraphs)
                mount(paragraph, ChangeSource.Api);
        });
        i = end;
    }

    return last;
}

function removeEmptyOriginWrapper(originWrapperBlock: Nullable<Parent>): void {
    const blockName = originWrapperBlock?.blockName;
    if (
        blockName !== 'paragraph'
        && blockName !== 'atx-heading'
        && blockName !== 'setext-heading'
    ) {
        return;
    }

    const originState = originWrapperBlock!.getState() as { text?: string };
    if (originState.text === '')
        originWrapperBlock!.remove();
}

function isSinglePlainUrl(text: string): boolean {
    return isHttpUrl(text);
}

function canPlainUrlFallbackAutoLink(
    text: string,
    content: string,
    start: { offset: number },
    end: { offset: number },
): boolean {
    const candidate
        = content.substring(0, start.offset)
            + text
            + content.substring(end.offset);

    return parseInline(candidate, { profile: 'inline' }).some(token =>
        token.type === 'auto_link_extension'
        && token.linkType === 'url'
        && token.range.start === start.offset
        && token.range.end === start.offset + text.length,
    );
}

function shouldPreserveBareUrlLinkForPaste(
    text: string,
    selection: IResolvedTextSelection,
): boolean {
    if (!isSinglePlainUrl(text))
        return false;
    const { anchor, focus, direction, isSelectionInSameBlock } = selection;
    if (isSelectionInSameBlock) {
        const cursor = anchor.block.getCursor();
        return !!cursor && !canPlainUrlFallbackAutoLink(text, anchor.block.text, cursor.start, cursor.end);
    }
    const [start, end] = direction === SelectionDirection.FORWARD ? [anchor, focus] : [focus, anchor];
    const content = start.block.text.slice(0, start.offset) + end.block.text.slice(end.offset);
    return !canPlainUrlFallbackAutoLink(text, content, start, start);
}

function seatCursorAtSeam(last: Nullable<Parent>, offset: number): void {
    const block = last?.lastContentInDescendant();
    if (!block)
        return;
    // A multi-paragraph paste can loosen the list. Setting the browser
    // range before that correction forces layout with the old spacing.
    const parent = last?.blockName === 'paragraph' ? last.parent : null;
    if (block.blockName === 'paragraph.content' && (parent?.blockName === 'list-item' || parent?.blockName === 'task-list-item')) {
        const point = { path: block.path, offset: Math.min(offset, block.text.length) };
        if (block.transactions.selectOnCommit({ kind: SelectionType.TEXT, anchor: point, focus: point }))
            return;
    }
    block.setCursor(offset, offset, true);
}

// Paragraphs merge inline; headings merge only into non-empty anchors.
// Return null when the pasted state must start a new block.
function inlineMergeText(state: TState, anchorHasText: boolean): Nullable<string> {
    switch (state.name) {
        case 'paragraph':
            return state.text;
        case 'atx-heading':
            return anchorHasText ? atxHeadingBody(state.text) : null;
        case 'setext-heading':
            return anchorHasText ? state.text : null;
        default:
            return null;
    }
}

// Keep the anchor's trailing text after the entire paste, not after its first line.
function finishPaste(myRE: MyRE, ctx: IPasteContext, remaining: TState[], tail: string, removeEmptyOrigin = false): void {
    const { anchorBlock } = ctx;

    if (remaining.length === 0) {
        const offset = anchorBlock.text.length;
        if (tail.length > 0) {
            anchorBlock.text += tail;
            anchorBlock.update();
        }
        anchorBlock.setCursor(offset, offset, true);

        return;
    }

    if (ctx.wrapperBlock?.blockName === 'atx-heading') {
        const split = splitAtxHeading(ctx.content, ctx.start.offset, ctx.end.offset);
        anchorBlock.text += split.suffix;
        anchorBlock.update();
        tail = split.tail;
    }
    const sewOffset = sewTail(remaining, tail);
    const last = insertStatesAfter(myRE, ctx.wrapperBlock, remaining);
    if (removeEmptyOrigin)
        removeEmptyOriginWrapper(ctx.originWrapperBlock);
    seatCursorAtSeam(last, sewOffset);
}

function pasteInlineMerge(
    myRE: MyRE,
    ctx: IPasteContext,
    states: TState[],
    mergeText: string,
    head: string,
    tail: string,
): void {
    const { anchorBlock } = ctx;
    const rest = states.slice(1);

    if (rest.length === 0) {
        anchorBlock.text = head + mergeText + tail;
        anchorBlock.update();
        const offset = head.length + mergeText.length;
        anchorBlock.setCursor(offset, offset, true);

        return;
    }

    anchorBlock.text = head + mergeText;
    anchorBlock.update();
    finishPaste(myRE, ctx, rest, tail);
}

function pasteNewline(
    myRE: MyRE,
    ctx: IPasteContext,
    states: TState[],
    head: string,
    tail: string,
): void {
    const { anchorBlock } = ctx;
    if (anchorBlock.text !== head) {
        anchorBlock.text = head;
        anchorBlock.update();
    }

    finishPaste(myRE, ctx, states, tail, head.length === 0);
}

function itemParaContent(list: Parent, itemIndex: number, paraIndex: number): Nullable<Content> {
    const item = list.find(itemIndex) as Parent | undefined;
    const para = item?.find(paraIndex) as Parent | undefined;

    return para?.firstContentInDescendant() ?? null;
}

interface IListMergeSeam {
    foldedOnly: boolean;
    itemIndex: number;
    paraIndex: number;
    head: string;
    sewOffset: number;
    canFold: boolean;
    pastedCount: number;
    trailingStates: TState[];
}

// Seat the caret after a list-merge rebuilds the list block: inside the folded
// paragraph, on trailing non-list content, or on the last pasted item (which is
// spliced in after the anchor, so it is no longer the list's last descendant).
function seatListMergeCursor(myRE: MyRE, newList: Parent, seam: IListMergeSeam): void {
    const { foldedOnly, itemIndex, paraIndex, head, sewOffset, canFold, pastedCount, trailingStates } = seam;
    if (foldedOnly) {
        const cursor = itemParaContent(newList, itemIndex, paraIndex);
        const offset = head.length + sewOffset;
        cursor?.setCursor(offset, offset, true);

        return;
    }
    if (trailingStates.length > 0) {
        const last = insertStatesAfter(myRE, newList, trailingStates);
        seatCursorAtSeam(last, sewOffset);

        return;
    }
    const lastPastedIndex = itemIndex + pastedCount - (canFold ? 1 : 0);
    seatCursorAtSeam(newList.find(lastPastedIndex) as Nullable<Parent>, sewOffset);
}

function getListPasteTarget(
    ctx: IPasteContext,
    firstState: TState,
) {
    if (!isAnyListState(firstState))
        return null;

    const listItemName = firstState.name === 'task-list' ? 'task-list-item' : 'list-item';
    const listItem = ctx.anchorBlock.closestBlock(listItemName);
    const listBlock = listItem?.parent;
    if (listItem == null || listBlock == null || listBlock.blockName !== firstState.name)
        return null;

    const listState = listBlock.getState();
    if (!isAnyListState(listState) || markdownListMarker(listState) !== markdownListMarker(firstState))
        return null;

    const itemIndex = listBlock.offset(listItem);
    // Loose list items may contain several paragraphs; merge at the caret paragraph.
    const paraIndex = ctx.wrapperBlock ? (listItem as Parent).offset(ctx.wrapperBlock) : 0;
    const currentItem = listState.children[itemIndex];
    const anchorPara = currentItem?.children[paraIndex];
    if (anchorPara == null || !isParagraphState(anchorPara))
        return null;

    return { firstState, listBlock, listState, itemIndex, paraIndex, currentItem, anchorPara };
}

function mergeListPaste(
    clipboard: Clipboard,
    states: TState[],
    head: string,
    tail: string,
    target: NonNullable<ReturnType<typeof getListPasteTarget>>,
): void {
    const { firstState, listBlock, listState, itemIndex, paraIndex, currentItem, anchorPara } = target;

    const sewOffset = sewTail(states, tail);
    const pastedItems = firstState.children;
    const pastedFirst = pastedItems[0].children[0];

    // Task lists append every pasted item; bullet and ordered lists merge the first paragraph inline.
    const canFold = firstState.name !== 'task-list' && isParagraphState(pastedFirst);

    const mergedChildren = [...listState.children];
    let foldedOnly = false;
    if (canFold) {
        anchorPara.text = head + pastedFirst.text;
        currentItem.children = [...currentItem.children, ...pastedItems[0].children.slice(1)];
        mergedChildren.splice(itemIndex + 1, 0, ...pastedItems.slice(1));
        foldedOnly
            = pastedItems.length === 1
                && pastedItems[0].children.length === 1
                && states.length === 1;
    }
    else {
        anchorPara.text = head;
        mergedChildren.splice(itemIndex + 1, 0, ...pastedItems);
    }

    const loose = listState.meta.loose || firstState.meta.loose;
    const mergedListState = {
        ...listState,
        meta: { ...listState.meta, loose },
        children: mergedChildren,
    };

    const newList = ScrollPage.loadBlock(mergedListState.name).create(
        clipboard.myRE,
        mergedListState,
    );
    listBlock.replaceWith(newList);

    seatListMergeCursor(clipboard.myRE, newList as Parent, {
        foldedOnly,
        itemIndex,
        paraIndex,
        head,
        sewOffset,
        canFold,
        pastedCount: pastedItems.length,
        trailingStates: states.slice(1),
    });
}

function applyParsedPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    markdown: string,
): boolean {
    const { myRE } = clipboard;
    const { anchorBlock, start, end, content } = ctx;

    // Literal plain-text insertion handles whitespace that block parsing would discard.
    if (markdown.trim().length === 0)
        return false;

    const states = new MarkdownToState({
        ...myRE.options,
        githubAlerts: myRE.options.githubAlerts && ctx.wrapperBlock?.parent?.isScrollPage === true,
    }).generate(markdown);

    if (states.length === 0)
        return false;

    const head = content.substring(0, start.offset);
    const tail = content.substring(end.offset);

    const remaining = mergePasteIntoHeading(
        anchorBlock,
        ctx.wrapperBlock,
        states,
        { startOffset: start.offset, endOffset: end.offset },
    );
    if (remaining !== states) {
        finishPaste(myRE, ctx, remaining, tail);

        return true;
    }

    const listTarget = getListPasteTarget(ctx, states[0]);
    if (listTarget) {
        mergeListPaste(clipboard, states, head, tail, listTarget);
        return true;
    }

    let mergeText = inlineMergeText(states[0], head.length > 0);

    // Pasting into a link destination `[text](|)`: a pasted whole markdown link
    // (e.g. a URL the clipboard delivered as a smart-link `[Title](url)`) must
    // contribute only its URL, otherwise it nests as `[text]([Title](url))`.
    if (mergeText != null && head.endsWith('](') && tail.startsWith(')')) {
        const linkMatch = mergeText.match(/^\[.*?\]\((.*)\)$/);
        if (linkMatch)
            mergeText = linkMatch[1];
    }

    if (mergeText != null)
        pasteInlineMerge(myRE, ctx, states, mergeText, head, tail);
    else
        pasteNewline(myRE, ctx, states, head, tail);
    return true;
}

function applyLiteralPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    initialMarkdown: string,
): void {
    const { anchorBlock, start, end, content } = ctx;
    let markdown = initialMarkdown;

    if (
        anchorBlock.blockName === 'table.cell.content'
        && clipboard.selection.table.hasSelection
    ) {
        if (!isSingleCellSelected(clipboard))
            return;

        anchorBlock.text = markdown.trim().replace(/\n/g, '<br/>');
        const offset = anchorBlock.text.length;
        anchorBlock.setCursor(offset, offset, true);
        clipboard.selection.table.clear();

        return;
    }

    // A language input accepts only the first line and must update the owning code block.
    if (anchorBlock.blockName === 'language-input') {
        const firstLine = initialMarkdown.split('\n')[0];
        const newLang
            = content.substring(0, start.offset)
                + firstLine
                + content.substring(end.offset);
        const offset = start.offset + firstLine.length;
        if (anchorBlock instanceof LangInputContent)
            anchorBlock.updateLanguage(newLang);
        else
            anchorBlock.text = newLang;
        anchorBlock.setCursor(offset, offset, true);

        return;
    }

    // Table cells preserve line breaks as <br/> within a single Markdown row.
    if (anchorBlock.blockName === 'table.cell.content')
        markdown = markdown.trim().replace(/\n/g, '<br/>');

    anchorBlock.text
        = content.substring(0, start.offset)
            + markdown
            + content.substring(end.offset);
    const offset = start.offset + markdown.length;
    anchorBlock.setCursor(offset, offset, true);
    if (
        anchorBlock instanceof CodeBlockContent
        && anchorBlock.outContainer
        && /html-block|math-block|diagram/.test(
            anchorBlock.outContainer.blockName,
        )
    ) {
        // The first attachment is the preview; narrow its shape before invoking update.
        const head = anchorBlock.outContainer.attachments.head;
        const updater = head as TreeNode & { update?: (text: string) => void };
        if (typeof updater.update === 'function')
            updater.update(anchorBlock.text);
    }
}

// Plain-text block HTML keeps its first line literal at the caret; remaining lines form an HTML block.
function applyPlainTextBlockHtml(clipboard: Clipboard, ctx: IPasteContext, text: string): void {
    const { anchorBlock, start, end, content } = ctx;
    const head = content.substring(0, start.offset);
    const tail = content.substring(end.offset);
    const lines = text.trim().split('\n');

    anchorBlock.text = head + lines[0] + tail;
    anchorBlock.update();
    const offset = head.length + lines[0].length;
    anchorBlock.setCursor(offset, offset, true);

    if (lines.length === 1)
        return;

    const htmlState = { name: 'html-block', text: lines.slice(1).join('\n') };
    const newBlock = ScrollPage.loadBlock(htmlState.name).create(clipboard.myRE, htmlState);
    ctx.wrapperBlock?.parent?.insertAfter(newBlock, ctx.wrapperBlock);
}

// Block-level HTML renders as a live HTML block instead of a fenced code block.
function applyHtmlBlockPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    text: string,
): void {
    const { myRE } = clipboard;
    const { wrapperBlock, originWrapperBlock } = ctx;
    const state = {
        name: 'html-block',
        text: text.trim(),
    };
    const newBlock = ScrollPage.loadBlock(state.name).create(myRE, state);
    wrapperBlock?.parent?.insertAfter(newBlock, wrapperBlock);

    removeEmptyOriginWrapper(originWrapperBlock);

    const offset = state.text.length;
    newBlock.lastContentInDescendant().setCursor(offset, offset, true);
}

// Clipboard values must be captured before async work can detach the DataTransfer.
interface IPasteData {
    documentGeneration: number;
    text: string;
    html: string;
    imageFile: File | null;
    pasteType: PasteType;
    internalImage?: IClipboardImage | null;
}

function applyNormalizedPaste(
    clipboard: Clipboard,
    anchorBlock: Content,
    text: string,
    html: string,
    pasteType: PasteType,
): boolean {
    const { bulletListMarker } = clipboard.myRE.options;
    const copyType = getCopyTextType(html, text, pasteType);

    const { start, end } = anchorBlock.getCursor()!;
    const { text: content } = anchorBlock;
    const wrapperBlock = anchorBlock.getAnchor();
    const ctx: IPasteContext = {
        anchorBlock,
        wrapperBlock,
        originWrapperBlock: wrapperBlock,
        start,
        end,
        content,
    };

    if (/html|text/.test(copyType)) {
        const markdown
            = copyType === 'html' && anchorBlock.blockName !== 'codeblock.content'
                ? new HtmlToMarkdown({ bulletListMarker }).generate(html)
                : text;

        // Even a single pasted line can introduce block syntax such as a heading or list.
        const isLiteralAnchor
            = anchorBlock.blockName === 'language-input'
                || anchorBlock.blockName === 'table.cell.content'
                || anchorBlock.blockName === 'codeblock.content';

        const isPlainInlineSpaces = /^ +$/.test(text);

        if (!markdown && !isPlainInlineSpaces)
            return false;
        if (isLiteralAnchor || isPlainInlineSpaces)
            applyLiteralPaste(clipboard, ctx, isPlainInlineSpaces ? text : markdown);
        else
            return applyParsedPaste(clipboard, ctx, markdown);
    }
    else if (pasteType === PasteType.PASTE_AS_PLAIN_TEXT) {
        applyPlainTextBlockHtml(clipboard, ctx, text);
    }
    else {
        applyHtmlBlockPaste(clipboard, ctx, text);
    }
    return true;
}

// Keep the original range intact throughout async work. Cut and insert in the
// same history entry, including when a cut replaces a language input with a
// paragraph. An empty conversion must roll the cut back, too.
function replaceSelectedRange(clipboard: Clipboard, insert: (block: Content) => boolean): void {
    const emptyPaste = new Error('No paste target or content');
    try {
        clipboard.myRE.transact(() => {
            clipboard.cutHandler();
            const block = clipboard.selection.getTextSelection()?.anchor.block;
            if (!block?.getCursor() || !insert(block))
                throw emptyPaste;
        });
    }
    catch (error) {
        if (error !== emptyPaste)
            throw error;
    }
}

async function applyTextPaste(
    clipboard: Clipboard,
    selection: IResolvedTextSelection,
    text: string,
    data: IPasteData,
    isCurrent: () => boolean,
): Promise<void> {
    let { html } = data;
    const { pasteType } = data;
    // Preserve source provenance before synthetic URL/table HTML promotion.
    const hasClipboardHtml = html !== '';
    if (text.length > 0 && hasMarkdownSource(html))
        html = '';

    // Firefox can supply a pasted URL without HTML.
    if (isHttpUrl(text) && !html) {
        const link = document.createElement('a');
        link.setAttribute('href', text);
        link.textContent = text;
        html = link.outerHTML;
    }

    // Apple Numbers may supply table HTML only in text/plain; route it through HTML conversion.
    if (!html && isStandaloneTableHtml(text))
        html = text;

    html = await normalizePastedHTML(html, {
        fetchLinkHtml: clipboard.myRE.options.fetchLinkHtml,
        resolveLinkTitles: pasteType === PasteType.NORMAL,
        preserveBareUrlLinks: hasClipboardHtml && shouldPreserveBareUrlLinkForPaste(text, selection),
    });
    if (!isCurrent())
        return;
    const insert = (block: Content) => applyNormalizedPaste(clipboard, block, text, html, pasteType);
    if (selection.isSelectionInSameBlock)
        clipboard.myRE.transact(() => insert(selection.anchor.block));
    else
        replaceSelectedRange(clipboard, insert);
}

async function pasteInternalImageText(clipboard: Clipboard, data: IPasteData): Promise<void> {
    const selection = clipboard.selection.getTextSelection();
    const isCurrent = clipboard.captureReadTarget(selection);
    if (selection && isCurrent)
        await applyTextPaste(clipboard, selection, data.text, { ...data, html: '' }, isCurrent);
}

async function pasteImageOverRange(clipboard: Clipboard, src: string, isCurrent: () => boolean): Promise<void> {
    // A loading placeholder would itself discard the selected blocks.
    const resolved = await clipboard.myRE.options.imageAction?.({ src, alt: '', title: '' });
    if (isCurrent())
        replaceSelectedRange(clipboard, block => !!insertImageText(block, resolved || src));
}

async function pasteExternalData(clipboard: Clipboard, data: IPasteData, target: Content): Promise<void> {
    const { imageFile, pasteType, documentGeneration } = data;
    const selectedImage = clipboard.selection.image;
    if (selectedImage && pasteType === PasteType.NORMAL) {
        const { block, imageInfo: { token } } = selectedImage;
        const range = { ...token.range };
        const original = block.text.slice(range.start, range.end);
        const src = await resolveImageSrc(clipboard, imageFile);
        // An image selection has no text target. Even a failed lookup must
        // not fall through to a new text selection in this paragraph.
        if (src !== null && clipboard.isCurrentTarget(block, documentGeneration)
            && block.text.slice(range.start, range.end) === original) {
            await replaceImageAt(clipboard, block, range, src);
        }
        return;
    }

    const selection = clipboard.selection.getTextSelection();
    if (!selection)
        return;

    const { isSelectionInSameBlock, anchor } = selection;
    const anchorBlock = anchor.block;
    if (!anchorBlock || anchorBlock !== target || !clipboard.isCurrentTarget(anchorBlock, documentGeneration))
        return;

    const isCurrent = clipboard.captureReadTarget(selection);
    if (!isCurrent)
        return;

    // Normalize newlines before computing offsets or splitting lines.
    const text = data.text.replace(/\r\n?/g, '\n');
    if (isSelectionInSameBlock && !imageFile && !clipboard.selection.image) {
        const urlPaste = getUrlPaste(clipboard, anchorBlock, text, pasteType);
        if (urlPaste) {
            pasteUrl(clipboard, anchorBlock, urlPaste);
            return;
        }
    }

    if (pasteType === PasteType.NORMAL) {
        const src = await resolveImageSrc(clipboard, imageFile);
        if (!isCurrent())
            return;
        if (src !== null) {
            if (isSelectionInSameBlock)
                await insertImageSrc(clipboard, anchorBlock, src);
            else
                await pasteImageOverRange(clipboard, src, isCurrent);
            return;
        }
    }

    if (text)
        await applyTextPaste(clipboard, selection, text, data, isCurrent);
}

async function applyPaste(clipboard: Clipboard, data: IPasteData): Promise<void> {
    const target = clipboard.selection.image?.block ?? clipboard.selection.getTextSelection()?.anchor.block;
    if (!target || !clipboard.isCurrentTarget(target, data.documentGeneration))
        return;

    if (data.pasteType === PasteType.PASTE_AS_PLAIN_TEXT && clipboard.selection.image)
        clipboard.cutHandler();

    if (data.pasteType === PasteType.NORMAL && data.internalImage) {
        if (/^(?:codeblock\.content|language-input)$/.test(target.blockName))
            await pasteInternalImageText(clipboard, data);
        else
            await pasteClipboardImage(clipboard, data.internalImage);
        return;
    }

    await pasteExternalData(clipboard, data, target);
}

export function pasteSelection(
    clipboard: Clipboard,
    event: ClipboardEvent,
    // DataTransfer is valid only during event dispatch.
    rawText?: string,
    rawHtml?: string,
): Promise<void> {
    event.preventDefault();
    event.stopPropagation();

    if (!event.clipboardData)
        return Promise.resolve();

    const text = rawText ?? event.clipboardData.getData('text/plain');
    const html = rawHtml ?? event.clipboardData.getData('text/html');
    const imageFile = getClipboardImageFile(event.clipboardData);

    return applyPaste(clipboard, {
        documentGeneration: clipboard.myRE.editor.documentGeneration,
        text,
        html,
        imageFile,
        pasteType: clipboard.pasteType,
        internalImage: readClipboardImage(html, text),
    });
}

// Treat the supplied text as Markdown source without synthesizing rich HTML.
export function pastePlainText(clipboard: Clipboard, text: string): Promise<void> {
    return applyPaste(clipboard, {
        documentGeneration: clipboard.myRE.editor.documentGeneration,
        text,
        html: '',
        imageFile: null,
        pasteType: PasteType.PASTE_AS_PLAIN_TEXT,
    });
}
