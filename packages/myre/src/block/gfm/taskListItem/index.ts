import type { MyRE } from '../../../myre';
import type { ITaskListItemMeta, ITaskListItemState } from '../../../state/types';
import type { TBlockPath } from '../../types';
import type TaskListCheckbox from '../taskListCheckbox';
import { CLASS_NAMES } from '../../../config';
import { mixins } from '../../../utils';
import { LinkedList } from '../../base/linkedList/linkedList';
import Parent from '../../base/parent';
import IContainerQueryBlock from '../../mixins/containerQueryBlock';
import { ScrollPage } from '../../scrollPage';

@mixins(IContainerQueryBlock)
class TaskListItem extends Parent {
    override children: LinkedList<Parent> = new LinkedList();

    meta: ITaskListItemMeta;

    static override blockName = 'task-list-item';

    static create(myRE: MyRE, state: ITaskListItemState) {
        const listItem = new TaskListItem(myRE, state);

        listItem.appendAttachment(
            ScrollPage.loadBlock('task-list-checkbox').create(myRE, state.meta),
        );

        listItem.append(
            ...state.children.map(child =>
                ScrollPage.loadBlock(child.name).create(myRE, child),
            ),
        );

        return listItem;
    }

    override get path(): TBlockPath {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset, 'children'];
    }

    get checked() {
        return this.meta.checked;
    }

    set checked(checked) {
        if (!this.myRE.canMutate)
            return;
        const oldCheckStatus = this.meta.checked;

        if (checked !== oldCheckStatus) {
            this.setChecked(checked);
            const { path } = this;
            path.pop();
            path.push('meta', 'checked');

            this.transactions.replaceOperation(path, oldCheckStatus, checked);
        }
    }

    setChecked(checked: boolean) {
        this.meta.checked = checked;
        this.attachments.forEach((attachment) => {
            if (attachment.blockName === 'task-list-checkbox')
                (attachment as TaskListCheckbox).syncDom(checked);
        });
    }

    constructor(myRE: MyRE, { meta }: ITaskListItemState) {
        super(myRE);
        this.tagName = 'li';
        this.meta = meta;
        this.classList = [CLASS_NAMES.MU_TASK_LIST_ITEM];
        this.createDomNode();
    }

    override getState(): ITaskListItemState {
        const state: ITaskListItemState = {
            name: 'task-list-item',
            meta: { ...this.meta },
            children: this.children.map(child => child.getState()),
        };

        return state;
    }
}

export default TaskListItem;
