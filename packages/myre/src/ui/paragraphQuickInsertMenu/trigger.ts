import type Format from '../../block/base/format';
import { tokenEvents } from '../../inline/model/traversal';

export interface ISlashRange {
    start: number;
    end: number;
    text: string;
    generation: number;
}

const literalTokens = new Set([
    'inline_code',
    'inline_math',
    'inline_diff',
    'image',
    'link',
    'reference_image',
    'reference_link',
    'reference_definition',
    'auto_link',
    'auto_link_extension',
]);

function isLiteralSlash(text: string, start: number) {
    const left = text.slice(Math.max(0, start - 256), start);
    const word = left.split(/[\s，。！？、；：（）【】()[\]<>]/u).pop()!;

    // Keep Chinese enumeration punctuation at the beginning of a line only.
    // A closing Markdown bracket ends a URL, so a new command can follow it.
    return (text[start] === '、' && start > 0 && !left.endsWith('\n'))
        || /[\\/<]$/.test(left)
        || /^(?:~|\.{1,2}|\d+|[a-z]:)$/i.test(word)
        || /(?:https?|file|ftp):$/i.test(word)
        || /[/\\]|\w\.\w/.test(word)
        || left.lastIndexOf('](') > left.lastIndexOf(')');
}

// Read up to the caret only. The text to its right is never part of the query.
export function slashRange(leaf: Format): ISlashRange | null {
    const { text } = leaf;
    if (!/[/／、]/.test(text))
        return null;
    const cursor = leaf.getCursor();
    if (!cursor?.isCollapsed)
        return null;
    const end = cursor.start.offset;
    const tail = text.slice(Math.max(0, end - 64), end);
    const match = /[/／、][\p{L}\p{M}\p{N}# _-]*$/u.exec(tail);
    if (!match || /^\s/.test(match[0].slice(1)))
        return null;
    const start = end - match[0].length;
    if (isLiteralSlash(text, start))
        return null;

    if (start > 0 && /[`$[<{}]/.test(text)) {
        for (const { token, exiting } of tokenEvents(leaf.getFormatsInRange(cursor).tokens)) {
            if (!exiting && token.range.start < start && token.range.end > start && literalTokens.has(token.type))
                return null;
        }
    }

    return { start, end, text, generation: leaf.myRE.editor.documentGeneration };
}
