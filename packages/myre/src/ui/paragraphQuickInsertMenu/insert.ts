import type Format from '../../block/base/format';
import type { MyRE } from '../../myre';
import type { ListStyle } from '../../utils/listMarker';
import type { QuickItem } from './commands';
import type { ISlashRange } from './trigger';
import { replaceBlockByLabel } from '../../block/blockTransforms';
import ParagraphContent from '../../block/content/paragraphContent';
import { ScrollPage } from '../../block/scrollPage';
import { CLASS_NAMES } from '../../config';
import emptyStates from '../../config/emptyStates';
import { getCursorReference } from '../../selection';
import { deepClone } from '../../utils';
import { getImageInfo } from '../../utils/image';
import { toListDelimiter } from '../../utils/listMarker';

function currentTarget(leaf: Format, range: ISlashRange) {
    const { myRE } = leaf;
    return myRE.canMutate && !myRE.editor.isComposing && myRE.editor.documentGeneration === range.generation
        && !!leaf.outMostBlock && myRE.isBlockInDocument(leaf) && leaf.text === range.text;
}

function insertInline(leaf: Format, item: QuickItem, { start, end, text }: ISlashRange) {
    // format() toggles matching neighbours. A slash command must never
    // unwrap existing syntax just because the caret touches its closing mark.
    const [before, after] = item.template!;
    const offset = start + before.length;
    leaf.text = text.slice(0, start) + before + after + text.slice(end);
    leaf.setCursor(offset, offset, true);
    if (item.label === 'image') {
        const images = leaf.domNode!.querySelectorAll<HTMLElement>(`.${CLASS_NAMES.MU_EMPTY_IMAGE}`);
        for (const image of images) {
            const imageInfo = getImageInfo(image);
            if (imageInfo.token.range.start === start) {
                leaf.myRE.eventCenter.emit('myre-image-selector', { block: leaf, reference: image, imageInfo });
                break;
            }
        }
    }
}

const numbering = new Map<string, ListStyle>([
    ['alpha-list', 'lower-alpha'],
    ['roman-list', 'lower-roman'],
    ['auto-list', 'default'],
]);

function createExtendedBlock(myRE: MyRE, label: string) {
    if (label === 'multiline-quote') {
        const quote = deepClone(emptyStates['block-quote']);
        quote.meta = { style: 'fenced' };
        return ScrollPage.loadBlock(quote.name).create(myRE, quote);
    }
    const style = numbering.get(label);
    if (!style)
        return null;
    const list = deepClone(emptyStates['order-list']);
    list.meta.style = style;
    list.meta.loose = myRE.options.preferLooseListItem;
    list.meta.delimiter = toListDelimiter(myRE.options.orderListDelimiter);
    return ScrollPage.loadBlock(list.name).create(myRE, list);
}

function insertBlock(leaf: ParagraphContent, item: QuickItem, range: ISlashRange) {
    const { myRE } = leaf;
    const { start, end, text } = range;
    const block = leaf.parent!;
    const splitAndInsert = (size?: { rows: number; columns: number }) => {
        if (!currentTarget(leaf, range))
            return;
        myRE.transact(() => {
            // Only the command is disposable. Surrounding text stays inside
            // the original container, including list items and blockquotes.
            const parent = block.parent!;
            const paragraph = ScrollPage.loadBlock('paragraph');
            if (start > 0)
                parent.insertBefore(paragraph.create(myRE, { name: 'paragraph', text: text.slice(0, start) }), block);
            if (end < text.length)
                parent.insertAfter(paragraph.create(myRE, { name: 'paragraph', text: text.slice(end) }), block);

            if (size) {
                myRE.createTable(size, { replace: true, block });
            }
            else if (item.template) {
                const [before, after] = item.template;
                leaf.text = before + after;
                leaf.setCursor(before.length, before.length, true);
            }
            else {
                const extension = createExtendedBlock(myRE, item.label);
                if (extension) {
                    block.replaceWith(extension);
                    extension.firstContentInDescendant()?.setCursor(0, 0, true);
                    return;
                }
                replaceBlockByLabel({ block, myRE, label: item.label });
            }
        });
    };

    // Canceling the picker leaves both the command and its context intact.
    if (item.label === 'table' && (start > 0 || end < text.length)) {
        const reference = getCursorReference() ?? block.domNode;
        if (!reference)
            return;
        const position = myRE.getHistoryPosition();
        myRE.eventCenter.emit('myre-table-picker', { row: -1, column: -1 }, reference, (row: number, column: number) => {
            if (myRE.getHistoryPosition() === position)
                splitAndInsert({ rows: row + 1, columns: column + 1 });
        });
        return;
    }
    splitAndInsert();
}

export function insertCommand(leaf: Format, item: QuickItem, range: ISlashRange) {
    const { myRE } = leaf;
    if (!currentTarget(leaf, range))
        return;
    const cursor = leaf.getCursor();
    if (!cursor?.isCollapsed || cursor.start.offset !== range.end)
        return;
    if (item.inline)
        myRE.transact(() => insertInline(leaf, item, range));
    else if (leaf instanceof ParagraphContent)
        insertBlock(leaf, item, range);
}
