import { rustContentKey, rustMeasure } from './rustText';

// Count UTF-16 units just as String.length does. Chinese characters each
// contribute a word, but removing them must not split the surrounding token.
// A run of two or more LF characters separates non-empty paragraphs.
function fallbackCount(markdown: string) {
    let paragraph = 0;
    let word = 0;
    let character = 0;
    let inParagraph = false;
    let inToken = false;
    const space = /\s/;

    for (let i = 0; i < markdown.length; i++) {
        const code = markdown.charCodeAt(i);
        if (code === 10 && (markdown.charCodeAt(i - 1) === 10 || markdown.charCodeAt(i + 1) === 10)) {
            inParagraph = false;
            inToken = false;
            continue;
        }
        if (!inParagraph) {
            inParagraph = true;
            paragraph++;
        }
        if (code >= 0x4E00 && code <= 0x9FA5) {
            word++;
            character++;
        }
        else if (code === 32 || (code >= 9 && code <= 13) || (code >= 0xA0 && space.test(markdown[i]))) {
            inToken = false;
        }
        else {
            if (!inToken)
                word++;
            inToken = true;
            character++;
        }
    }

    return { word, paragraph, character, all: markdown.length };
}

// Save normalizes trailing CR/LF. Match Rust's FNV-1a over UTF-16 using
// two 32-bit halves, without allocating a BigInt for every code unit.
function fallbackKey(content: string): bigint {
    const normalized = content.replace(/[\r\n]+$/, '');
    let high = 0xCBF29CE4;
    let low = 0x84222325;
    for (let i = 0; i < normalized.length; i++) {
        low = (low ^ normalized.charCodeAt(i)) >>> 0;
        const product = low * 435;
        const carry = Math.floor(product / 0x100000000);
        high = (Math.imul(high, 435) + (low << 8) + carry) >>> 0;
        low = product >>> 0;
    }
    return (BigInt(high) << 32n) | BigInt(low);
}

export function wordCount(markdown: string) {
    return rustMeasure(markdown, false)?.wordCount ?? fallbackCount(markdown);
}

export function hashContent(markdown: string): bigint {
    return rustContentKey(markdown) ?? fallbackKey(markdown);
}

/** Compute the displayed counts and undo-to-saved key for the same snapshot. */
export function analyzeText(markdown: string) {
    return rustMeasure(markdown, true) ?? {
        wordCount: fallbackCount(markdown),
        contentKey: fallbackKey(markdown),
    };
}
