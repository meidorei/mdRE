import type TaskListItem from '../../taskListItem';
// @vitest-environment happy-dom

import type TaskListCheckbox from '../index';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';
import { ChangeSource } from '../../../../types';

const bootedMyREs: MyRE[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    // `destroy()` detaches the engine's DOM listeners — including the
    // `document`-level handlers registered during init — and removes the host
    // node, so listeners don't leak across tests.
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string, options: Record<string, unknown> = {}): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, {
        markdown,
        ...options,
    } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}

// A parent task item with two nested children, all unchecked. State shape:
//   task-list > task-list-item(meta.checked) > [ paragraph, task-list > ... ]
const NESTED_TASKS = '- [ ] parent\n\n  - [ ] child1\n  - [ ] child2\n';

function taskItems(myRE: MyRE): TaskListItem[] {
    const items: TaskListItem[] = [];
    const visit = (block: { constructor: { blockName?: string }; children?: { forEach: (cb: (b: unknown) => void) => void } }) => {
        if ((block.constructor as { blockName?: string }).blockName === 'task-list-item')
            items.push(block as unknown as TaskListItem);
        block.children?.forEach(b => visit(b as typeof block));
    };
    visit(myRE.editor.scrollPage as unknown as Parameters<typeof visit>[0]);
    return items;
}

function checkboxOf(item: TaskListItem): TaskListCheckbox {
    let found: TaskListCheckbox | null = null;
    (item.attachments as unknown as { forEach: (cb: (a: TaskListCheckbox) => void) => void }).forEach((a) => {
        if ((a.constructor as { blockName?: string }).blockName === 'task-list-checkbox')
            found = a;
    });
    if (!found)
        throw new Error('task-list-checkbox attachment not found');
    return found;
}

function checkedFlags(myRE: MyRE): boolean[] {
    const flags: boolean[] = [];
    const walk = (nodes: ReturnType<MyRE['getState']>) => {
        for (const node of nodes) {
            const n = node as { name: string; meta?: { checked?: boolean }; children?: unknown };
            if (n.name === 'task-list-item')
                flags.push(!!n.meta?.checked);
            if (Array.isArray(n.children))
                walk(n.children as ReturnType<MyRE['getState']>);
        }
    };
    walk(myRE.getState());
    return flags;
}

describe('parity PG3: autoCheck task-list cascade', () => {
    it(
        'PG3: autoCheck cascades the toggle to descendant task items',
        async () => {
            const myRE = bootMyRE(NESTED_TASKS, { autoCheck: true });
            const [parent] = taskItems(myRE);
            expect(checkedFlags(myRE)).toEqual([false, false, false]);

            checkboxOf(parent).update(true, ChangeSource.User);

            await vi.waitFor(() => {
                expect(checkedFlags(myRE)).toEqual([true, true, true]);
            });
        },
    );

    it(
        'PG3: autoCheck re-derives the parent when all descendants become checked',
        async () => {
            const myRE = bootMyRE(NESTED_TASKS, { autoCheck: true });
            const [, child1, child2] = taskItems(myRE);
            expect(checkedFlags(myRE)).toEqual([false, false, false]);

            checkboxOf(child1).update(true, ChangeSource.User);
            checkboxOf(child2).update(true, ChangeSource.User);

            await vi.waitFor(() => {
                expect(checkedFlags(myRE)).toEqual([true, true, true]);
            });
        },
    );

    it(
        'PG3: autoCheck:false leaves descendants untouched when the parent toggles',
        async () => {
            const myRE = bootMyRE(NESTED_TASKS, { autoCheck: false });
            const [parent] = taskItems(myRE);
            expect(checkedFlags(myRE)).toEqual([false, false, false]);

            // The DOM click handler invokes `update(checked, 'user')`. With
            // `autoCheck` disabled, the cascade guard (`source !== 'api' &&
            // this.myRE.options.autoCheck`) is false, so only the toggled item
            // changes — descendants stay unchecked.
            checkboxOf(parent).update(true, ChangeSource.User);

            await vi.waitFor(() => {
                expect(checkedFlags(myRE)).toEqual([true, false, false]);
            });
        },
    );

    it(
        'PG3: a checked task item serializes as "- [x]"',
        async () => {
            const myRE = bootMyRE(NESTED_TASKS, { autoCheck: false });
            const [parent] = taskItems(myRE);

            checkboxOf(parent).update(true, ChangeSource.User);

            await vi.waitFor(() => {
                expect(checkedFlags(myRE)).toEqual([true, false, false]);
            });

            const markdown = myRE.getMarkdown();
            expect(markdown).toContain('- [x] parent');
            expect(markdown).toContain('- [ ] child1');
            expect(markdown).toContain('- [ ] child2');
        },
    );
});
