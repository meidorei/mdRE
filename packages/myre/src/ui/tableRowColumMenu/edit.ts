import type TableBodyCell from '../../block/gfm/table/cell';
import type { MenuItem } from './config';
import { ScrollPage } from '../../block/scrollPage';

/** Keep the edit and the surviving caret in the same undo step. */
export function editRowOrColumn(cell: TableBodyCell, item: MenuItem) {
    const { table, rowOffset, columnOffset, myRE } = cell;
    myRE.transact(() => {
        let cursor;
        if (item.action === 'insert') {
            if (item.target === 'row')
                cursor = table.insertRow(item.location === 'next' ? rowOffset + 1 : rowOffset);
            else
                cursor = table.insertColumn(item.location === 'right' ? columnOffset + 1 : columnOffset);
        }
        else {
            if (item.target === 'row')
                cursor = table.removeRow(rowOffset);
            else
                cursor = table.removeColumn(columnOffset);
            const page = myRE.editor.scrollPage;
            if (page && !page.firstChild) {
                const paragraph = ScrollPage.loadBlock('paragraph').create(myRE, { name: 'paragraph', text: '' });
                page.insertBefore(paragraph);
                cursor = paragraph.firstContentInDescendant();
            }
        }
        cursor?.setCursor(0, 0, true);
    });
}
