import type Clipboard from '../clipboard';
import type { IResolvedTextSelection } from '../selection/types';
import { insertTextAtCursor } from '../clipboard/cut';
import { createTextSelectionState } from '../selection/state';
import { SelectionDirection } from '../selection/types';

// Chromium's non-cancellable insertCompositionText can remove entire DOM
// blocks or replace only part of the preedit when a range spans paragraphs.
// Keep the native composition in one leaf and the document intact until commit.
export function startCrossBlockComposition(clipboard: Clipboard, range: IResolvedTextSelection) {
    const { muya, selection } = clipboard;
    const { anchor, focus, direction } = range;
    const original = createTextSelectionState(anchor, focus);
    const start = direction === SelectionDirection.FORWARD ? anchor : focus;
    const { block } = start;
    const { documentGeneration, jsonState } = muya.editor;
    const before = jsonState.rawState;
    if (!selection.setSelection(createTextSelectionState(start, start)))
        return;

    return (text: string) => {
        if (!muya.isBlockInDocument(block) || muya.editor.documentGeneration !== documentGeneration)
            return;
        const current = selection.getTextSelection();
        // Discard the browser's temporary text before resolving model offsets.
        block.update();
        if (muya.isReadOnly || jsonState.rawState !== before
            || current?.anchor.block !== block || current.focus.block !== block) {
            return;
        }
        if (!selection.setSelection(original) || !text)
            return;
        clipboard.cutHandler();
        insertTextAtCursor(clipboard, text);
    };
}
