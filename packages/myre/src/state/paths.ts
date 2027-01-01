import type { Path } from 'ot-json1';
import type { TState } from './types';

/** Narrow a value reached through a path in a validated document. */
export function isState(value: unknown): value is TState {
    return !!value && typeof value === 'object' && 'name' in value;
}

export function stateAtPath(root: unknown, path: Path): unknown {
    let value = root;
    for (const key of path) {
        if (!value || typeof value !== 'object')
            return undefined;
        value = (value as Record<string | number, unknown>)[key];
    }
    return value;
}
