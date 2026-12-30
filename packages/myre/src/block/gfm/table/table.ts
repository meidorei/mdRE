import type { MyRE } from '../../../myre';
import type { ITableState } from '../../../state/types';
import type TableRow from './row';
import { mixins } from '../../../utils';
import { LinkedList } from '../../base/linkedList/linkedList';
import Parent from '../../base/parent';
import IContainerQueryBlock from '../../mixins/containerQueryBlock';
import { ScrollPage } from '../../scrollPage';

@mixins(IContainerQueryBlock)
class TableInner extends Parent {
    override children: LinkedList<TableRow> = new LinkedList();

    static override blockName = 'table.inner';

    static create(myRE: MyRE, state: ITableState) {
        const table = new TableInner(myRE, state);

        table.append(
            ...state.children.map(child =>
                ScrollPage.loadBlock('table.row').create(myRE, child),
            ),
        );

        return table;
    }

    override get path() {
        return [...this.parent!.path, 'children'];
    }

    constructor(myRE: MyRE, _state: ITableState) {
        super(myRE);
        this.tagName = 'table';

        this.classList = ['mu-table-inner'];
        this.createDomNode();
    }

    override getState(): ITableState {
        const state: ITableState = {
            name: 'table',
            children: this.map(node => (node as TableRow).getState()),
        };

        return state;
    }
}

export default TableInner;
