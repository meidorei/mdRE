import type { ListItemToken, ListToken } from '../utils/marked/types';
import type {
    IBulletListState,
    IListItemState,
    IOrderListState,
    ITableState,
    ITaskListItemState,
    ITaskListState,
} from './types';
import { toListDelimiter } from '../utils/listMarker';

export type TListItemInfo = Pick<ListItemToken, 'listItemType' | 'bulletMarkerOrDelimiter' | 'orderMarker' | 'checked'>;

type TListInfo = Pick<ListToken, 'listType' | 'loose' | 'start' | 'ordered' | 'style' | 'delimiter'> & {
    items: TListItemInfo[];
};

export function buildListItemState(token: TListItemInfo): IListItemState | ITaskListItemState {
    const { listItemType, checked, orderMarker } = token;
    if (listItemType === 'task') {
        return {
            name: 'task-list-item',
            meta: {
                checked: Boolean(checked),
                ...(orderMarker ? { orderMarker } : {}),
            },
            children: [],
        };
    }
    else {
        return {
            name: 'list-item',
            ...(orderMarker ? { meta: { orderMarker } } : {}),
            children: [],
        };
    }
}

// `token` is one run of same-kind items (see compatibleTaskList).
export function buildListState(token: TListInfo): IOrderListState | IBulletListState | ITaskListState {
    const { listType, loose, start } = token;
    const bulletMarkerOrDelimiter = token.items[0].bulletMarkerOrDelimiter;
    const ordered = token.ordered === true;
    // Resolved by `compatibleTaskList` (list's first marker + run offset).
    const orderStart
        = typeof start === 'number' && Number.isFinite(start) ? start : 1;
    const sourceMarkers = token.items.map(item => item.orderMarker);
    const markers = sourceMarkers.every((marker): marker is string => !!marker)
        ? { sourceMarkers }
        : {};
    const delimiter = token.delimiter ?? toListDelimiter(bulletMarkerOrDelimiter);
    const style = token.style && token.style !== 'decimal' ? { style: token.style } : {};

    if (listType === 'order') {
        return {
            name: 'order-list',
            meta: {
                loose,
                start: orderStart,
                delimiter,
                ...style,
                ...markers,
            },
            children: [],
        };
    }

    if (listType === 'task') {
        return ordered
            ? {
                    name: 'task-list',
                    meta: {
                        ordered: true,
                        loose,
                        start: orderStart,
                        delimiter,
                        ...style,
                        ...markers,
                    },
                    children: [],
                }
            : {
                    name: 'task-list',
                    meta: { loose, marker: bulletMarkerOrDelimiter || '-' },
                    children: [],
                };
    }

    return {
        name: 'bullet-list',
        meta: { loose, marker: bulletMarkerOrDelimiter || '-' },
        children: [],
    };
}

interface ITableInfo {
    header: { text: string }[];
    align: (string | null)[];
    rows: { text: string }[][];
}

export function buildTableState(token: ITableInfo): ITableState {
    const { header, align, rows } = token;
    const tableState: ITableState = {
        name: 'table',
        children: [],
    };

    // Store the cell text as marked emits it (with the table `\|`
    // escape already resolved to a literal `|`), so the editor shows
    // `` `|` `` rather than the escaped `` `\|` `` inside inline code
    // (#4849). `escapeText` re-adds the `\|` escape on serialization,
    // keeping the markdown round-trip intact.
    tableState.children.push({
        name: 'table.row',
        children: header.map((h, i) => ({
            name: 'table.cell' as const,
            meta: { align: align[i] || 'none' },
            text: h.text,
        })),
    });

    tableState.children.push(
        ...rows.map(row => ({
            name: 'table.row' as const,
            children: row.map((c, i) => ({
                name: 'table.cell' as const,
                meta: { align: align[i] || 'none' },
                text: c.text,
            })),
        })),
    );

    return tableState;
}
