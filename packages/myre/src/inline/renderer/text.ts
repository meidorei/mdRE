import type { TextToken } from '../model/types';
import type Renderer from './index';
import type { ISyntaxRenderOptions } from './types';
import { CLASS_NAMES } from '../../config';

const plainTextClass = 'mu-plain-text';

function plainTextNode(node: ChildNode | null) {
    if (!(node instanceof HTMLSpanElement) || node.nextSibling || node.className !== plainTextClass)
        return;
    const child = node.firstChild;
    if (child?.nodeType === Node.TEXT_NODE && !child.nextSibling)
        return child;
}

export function isPlainTextSpan(node: ChildNode | null, text: string): boolean {
    return plainTextNode(node)?.nodeValue === text;
}

// A whole, unhighlighted text token has no syntax markers or mount effects.
// Keep the same wrapper as the VNode renderer, including on later repaints.
export function renderPlainText(container: HTMLElement, content: string, reuse = false): void {
    // Replaying a committed edit can keep the existing text node. Leaving
    // identical text alone also preserves a caret in an untouched paragraph.
    const current = reuse && content && plainTextNode(container.firstChild);
    if (current && current.parentElement?.attributes.length === 1) {
        if (current.nodeValue !== content)
            current.nodeValue = content;
        return;
    }
    const span = container.ownerDocument.createElement('span');
    span.className = plainTextClass;
    span.textContent = content;
    if (container.firstChild)
        container.textContent = '';
    container.appendChild(span);
}

export default function text(
    this: Renderer,
    { h, block, token, cursor, outerClass }: ISyntaxRenderOptions & { token: TextToken },
) {
    const { start, end } = token.range;

    const contentEnd = start + token.content.length;
    const nodes = [h(`span.${plainTextClass}`, this.highlight(h, block, start, contentEnd, token))];
    if (contentEnd < end) {
        // Ignored paragraph whitespace stays editable without affecting reading semantics (#5995).
        const className = this.getClassName(outerClass, block, token, cursor);
        nodes.push(h(`span.${className}.${CLASS_NAMES.MU_REMOVE}`, this.highlight(h, block, contentEnd, end, token)));
    }
    return nodes;
}
