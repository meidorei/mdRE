import { describe, expect, it } from 'vitest';
import { rustBackticks, rustContentKey, rustMeasure } from '../../src/utils/rustText';
import { analyzeText, hashContent, wordCount } from '../../src/utils/text';
import { original } from './reference';

// Compute the historic key independently of both optimized implementations.
function savedKey(text: string): bigint {
    const body = text.replace(/[\r\n]+$/, '');
    let key = 0xCBF29CE484222325n;
    for (let i = 0; i < body.length; i++)
        key = BigInt.asUintN(64, (key ^ BigInt(body.charCodeAt(i))) * 0x100000001B3n);
    return key;
}

function checkMetrics(text: string) {
    const contentKey = savedKey(text);
    const expected = { wordCount: original(() => wordCount(text)), contentKey };
    expect(rustMeasure(text, true)).toEqual(expected);
    expect(rustMeasure(text, false)).toEqual({ ...expected, contentKey: 0n });
    expect(rustContentKey(text)).toBe(contentKey);
    expect(analyzeText(text)).toEqual(expected);
    expect(original(() => hashContent(text))).toBe(contentKey);
}

describe('combined text metrics and UTF-16 transfer', () => {
    it('keeps word boundaries and paragraph counts across spaces in both input widths', () => {
        const ascii = Array.from({ length: 128 }, (_, code) => `a ${String.fromCharCode(code)} b\n\n `).join('');
        checkMetrics(ascii);
        checkMetrics(`中${ascii}📝`);
        checkMetrics(Array.from({ length: 0x10000 }, (_, code) => `a${String.fromCharCode(code)}b `).join(''));
        for (const separator of [' ', '\t', '\r', '\u00A0', '\u202F', '\u3000', '\uFEFF', '\u200B'])
            checkMetrics(`a中b${separator}c\n\n${separator}\n\n d `);
    });

    it('keeps sparse edits, split surrogate pairs and lone surrogates exact across copy windows', () => {
        for (const length of [8191, 8192, 8193, 12287, 12288, 12289, 32768]) {
            const source = 'word \n\n '.repeat(Math.ceil(length / 8)).slice(0, length);
            checkMetrics(`中${source.slice(1)}`);
            checkMetrics(`${source.slice(0, -1)}\uDFFF`);
            checkMetrics(`${source.slice(0, 4095)}📝${source.slice(4097)}`);
            checkMetrics(`${source.slice(0, 4096)}\uD800${source.slice(4097)}`);
        }
        checkMetrics('a中b \u0085\u00A0\uFEFF📝\n\n'.repeat(4000));
        checkMetrics('small after growth');
    });

    it('counts every trailing CR and LF while excluding only that suffix from saved keys', () => {
        for (const suffix of ['', '\n', '\n\n', '\r', '\r\n\r\n', '\n\n\r\n\n', '\r\n'.repeat(4096)]) {
            checkMetrics(suffix);
            checkMetrics(`ASCII paragraph\n\nword${suffix}`);
            checkMetrics(`中\n\n\uD800 \r\n\u2028${suffix}`);
        }
    });

    it('keeps UTF-16 offsets in other scanners sharing the input buffer', () => {
        const source = `中${'a'.repeat(8191)}\`📝\`${'b'.repeat(8192)}`;
        expect(rustBackticks(source)).toEqual(Uint32Array.of(8192, 8193, 8196, 0, 8195, 8196, 0, 0));
        checkMetrics(source);
    });
});
