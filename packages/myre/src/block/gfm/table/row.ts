import type { MyRE } from '../../../myre';
import type { ITableRowState } from '../../../state/types';
import type TableBodyCell from './cell';
import { mixins } from '../../../utils';
import { visibleTableTail } from '../../../utils/tablePipes';
import { LinkedList } from '../../base/linkedList/linkedList';
import Parent from '../../base/parent';
import IContainerQueryBlock from '../../mixins/containerQueryBlock';
import { ScrollPage } from '../../scrollPage';

@mixins(IContainerQueryBlock)
class TableRow extends Parent {
    override children: LinkedList<TableBodyCell> = new LinkedList();
    private _trailingCells?: string;

    static override blockName = 'table.row';

    static create(myRE: MyRE, state: ITableRowState) {
        const row = new TableRow(myRE);
        row._trailingCells = state.syntax?.trailingCells;

        row.append(
            ...state.children.map(child =>
                ScrollPage.loadBlock('table.cell').create(myRE, child),
            ),
        );

        return row;
    }

    override get path() {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset];
    }

    constructor(myRE: MyRE) {
        super(myRE);
        this.tagName = 'tr';

        this.classList = ['mu-table-row'];
        this.createDomNode();
    }

    override getState(): ITableRowState {
        const state: ITableRowState = {
            name: 'table.row',
            ...(this._trailingCells && { syntax: { trailingCells: this._trailingCells } }),
            children: this.map(node => (node as TableBodyCell).getState()),
        };

        return state;
    }

    // A promoted header cannot have hidden columns: the separator would
    // no longer match. Make the remaining source visible in its last cell.
    promoteToHeader() {
        if (!this._trailingCells || !this.myRE.canMutate)
            return;
        const cell = this.lastContentInDescendant();
        if (!cell)
            return;
        const tail = visibleTableTail(this._trailingCells);
        if (tail) {
            cell.text = cell.text ? `${cell.text} | ${tail}` : tail;
            cell.update();
        }
        this.transactions.removeOperation([...this.path, 'syntax']);
        this._trailingCells = undefined;
    }
}

export default TableRow;
