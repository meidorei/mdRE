import type { MarkedExtension } from 'marked';

// Marked 18 repeats its Setext choice per character and its paragraph
// lookahead per line. A long unbroken block can exhaust V8's regexp stack.
// A blank line bounds both rules, so ordinary documents keep the original
// tokenizer even if the remaining document is large.
const LIMIT = 64 * 1024;

function longBlock(src: string) {
    return src.length >= LIMIT && !src.slice(0, LIMIT).includes('\n\n');
}

// Reuse the active grammar's interruption tests, including its GFM table
// lookahead. Sticky expressions test the original source at a line boundary
// without copying a suffix or changing end-of-input assertions.
function setextRules(rule: RegExp) {
    const head = '((?:.|\\n';
    const tail = ')+?)\\n';
    const start = rule.source.indexOf(head);
    const end = rule.source.lastIndexOf(tail);
    if (start < 0 || end <= start)
        return;
    return {
        first: new RegExp(rule.source.slice(0, start), rule.flags),
        continuation: new RegExp(rule.source.slice(start + head.length, end), 'y'),
        underline: new RegExp(rule.source.slice(end + tail.length), 'y'),
    };
}

function paragraphRule(rule: RegExp) {
    const head = '^([^\\n]+(?:\\n';
    const tail = '[^\\n]+)*)';
    if (!rule.source.startsWith(head) || !rule.source.endsWith(tail))
        return;
    return new RegExp(rule.source.slice(head.length, -tail.length), 'y');
}

export default function longBlocks(): MarkedExtension {
    return {
        tokenizer: {
            lheading(src) {
                if (!longBlock(src))
                    return false;
                const rules = setextRules(this.rules.block.lheading);
                if (!rules)
                    return false;
                if (!rules.first.test(src))
                    return;

                // The dot in the original rule also stops at CR, LS and PS.
                const breaks = /[\r\n\u2028\u2029]/g;
                while (breaks.test(src)) {
                    const offset = breaks.lastIndex;
                    if (src[offset - 1] !== '\n')
                        return;
                    // An underline wins over a thematic break at this point.
                    rules.underline.lastIndex = offset;
                    const marker = rules.underline.exec(src);
                    if (offset > 1 && marker) {
                        const text = src.slice(0, offset - 1).trim();
                        const end = src.indexOf('\n', offset);
                        return {
                            type: 'heading',
                            raw: end < 0 ? src : src.slice(0, end),
                            depth: marker[1][0] === '=' ? 1 : 2,
                            text,
                            tokens: this.lexer.inline(text),
                        };
                    }
                    rules.continuation.lastIndex = offset;
                    if (!rules.continuation.test(src))
                        return;
                }
            },
            paragraph(src) {
                if (!longBlock(src))
                    return false;
                const continuation = paragraphRule(this.rules.block.paragraph);
                if (!continuation)
                    return false;
                let end = src.indexOf('\n');
                while (end > 0 && end + 1 < src.length && src[end + 1] !== '\n') {
                    continuation.lastIndex = end + 1;
                    if (!continuation.test(src))
                        break;
                    end = src.indexOf('\n', end + 1);
                }
                const text = end < 0 ? src : src.slice(0, end);
                if (text)
                    return { type: 'paragraph', raw: text, text, tokens: this.lexer.inline(text) };
            },
        },
    };
}
