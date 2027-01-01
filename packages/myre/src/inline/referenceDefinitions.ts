import type { IParagraphState, TState } from '../state/types';
import type { Labels, ReferenceDefinitionToken } from './model/types';
import { decodeMarkdownString } from '../utils/markdownEscape';
import { referenceTail } from './parser/linkDestination';
import { beginRules } from './parser/rules';
import { normalizeReferenceLabel } from './referenceLabel';

export function parseReferenceDefinition(text: string): Omit<ReferenceDefinitionToken, 'type' | 'parent' | 'range'> | null {
    if (/^ {0,3}\[/.test(text) && text.includes(']:') && /[\n<(\\]/.test(text)) {
        const head = /^( {0,3}\[)((?:\\.|[^[\]\\\n]){1,999})\]:/.exec(text);
        if (head && head[2].length <= 999 && head[2].trim()) {
            const tail = referenceTail(text, head[0].length);
            if (tail) {
                const backlash = /\\*$/.exec(head[2])![0];
                const label = head[2].slice(0, head[2].length - backlash.length);
                return { raw: text, leftBracket: head[1], label, backlash, ...tail };
            }
        }
    }
    const match = beginRules.reference_definition.exec(text);
    if (!match)
        return null;
    return {
        raw: match[0],
        leftBracket: match[1],
        label: match[2],
        backlash: match[3] || '',
        rightBracket: match[4],
        leftHrefMarker: match[5] || '',
        href: match[6],
        rightHrefMarker: match[7] || '',
        leftTitleSpace: match[8],
        titleMarker: match[9] || '',
        title: match[10] || '',
        rightTitleSpace: match[11] || '',
    };
}

export function getReferenceDefinition(blockOrState: Pick<IParagraphState, 'text'>) {
    const definition = parseReferenceDefinition(blockOrState.text);
    if (!definition)
        return { label: null, info: null };
    return {
        label: normalizeReferenceLabel(definition.label + definition.backlash),
        info: {
            href: decodeMarkdownString(definition.href),
            title: decodeMarkdownString(definition.title),
        },
    };
}

export class ReferenceDefinitionIndex {
    private _labelsState: readonly TState[] | null = null;
    private _labels: Labels = new Map();

    // Definitions live in paragraphs across the document; rescanning for every block caused #4887.
    collect(state: readonly TState[], read = getReferenceDefinition): Labels {
        if (this._labelsState === state)
            return this._labels;

        const labels = new Map();
        // Only keep a position per nesting level. A long run of prose needs
        // neither an iterator result nor a definition parse per paragraph.
        const stack = [{ nodes: state, index: 0 }];
        while (stack.length) {
            const frame = stack[stack.length - 1];
            if (frame.index === frame.nodes.length) {
                stack.pop();
                continue;
            }
            const node = frame.nodes[frame.index++];
            if (node.name === 'paragraph') {
                if (!node.text.includes('['))
                    continue;
                const { label, info } = read(node);
                if (label && info && !labels.has(label))
                    labels.set(label, info);
            }
            else if ('children' in node && Array.isArray(node.children)) {
                stack.push({ nodes: node.children, index: 0 });
            }
        }

        this._labels = labels;
        this._labelsState = state;
        return labels;
    }
}
