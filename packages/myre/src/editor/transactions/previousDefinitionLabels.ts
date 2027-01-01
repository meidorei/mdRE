import type { JSONOp, JSONOpComponent } from 'ot-json1';
import type { TState } from '../../state/types';
import { type as json1 } from 'ot-json1';
import { ReferenceDefinitionIndex } from '../../inline/referenceDefinitions';
import { isState, stateAtPath } from '../../state/paths';
import { hasPick } from '../../utils';

// A deleted paragraph never receives update(), and an edited one can
// change labels. Inspect only the old blocks touched by this operation.
// The live tree has already changed on paste, but not on history replay.
export function previousDefinitionLabels(before: readonly TState[], operation: JSONOp) {
    if (operation === null)
        return;
    const affected: TState[] = [];
    const cursor = json1.readCursor(operation);
    cursor.traverse(null, (component: JSONOpComponent) => {
        if (!hasPick(component) && !component.es)
            return;
        const path = cursor.getPath();
        if (component.es && path.pop() !== 'text')
            return;
        const block = stateAtPath(before, path);
        if (isState(block) && ('children' in block || (block.name === 'paragraph' && block.text.includes('['))))
            affected.push(block);
    });
    if (affected.length)
        return new ReferenceDefinitionIndex().collect(affected);
}
