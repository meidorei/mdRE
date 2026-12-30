import { describe, expect, it } from 'vitest';
import { wordCount } from '../index';

describe('wordCount', () => {
    it('counts plain ASCII words', () => {
        expect(wordCount('hello world')).toEqual({
            word: 2,
            character: 10,
            paragraph: 1,
            all: 11,
        });
    });

    it('counts each CJK character as its own word', () => {
        const result = wordCount('你好 world');
        expect(result.word).toBe(3);
        expect(result.character).toBe(7);
        expect(result.paragraph).toBe(1);
        expect(result.all).toBe(8);
    });

    it('splits paragraphs on blank lines', () => {
        const result = wordCount('a\n\nb\n\nc');
        expect(result.paragraph).toBe(3);
        expect(result.word).toBe(3);
        expect(result.character).toBe(3);
        expect(result.all).toBe(7);
    });

    it('returns all zeros for the empty string', () => {
        expect(wordCount('')).toEqual({
            word: 0,
            character: 0,
            paragraph: 0,
            all: 0,
        });
    });
});

// The previous implementation is the compatibility oracle for the single pass.
function reference(markdown: string) {
    const paragraph = markdown.split(/\n{2,}/).filter(Boolean).length;
    const rest = markdown.replace(/[\u4E00-\u9FA5]/g, '');
    const tokens = rest.split(/\s+/).filter(Boolean);
    const chinese = markdown.length - rest.length;
    return {
        word: chinese + tokens.length,
        paragraph,
        character: tokens.reduce((n, token) => n + token.length, chinese),
        all: markdown.length,
    };
}

describe('wordCount compatibility', () => {
    it('preserves token joining, blank lines and UTF-16 character units', () => {
        for (const value of [
            '',
            'a文b',
            'a中b 汉字 c',
            'a b',
            '\n',
            '\n\n',
            '\n\n\n',
            '\n\n \n\n',
            'a\r\n\r\nb',
            '\n a\n\n\nb\n\n',
            '  ',
            '🇨🇳 👨‍👩‍👧‍👦 é',
            '\u4DFF\u4E00\u9FA5\u9FA6',
            'a\u00A0b\u3000c\u200Bd\uFEFFe',
        ])
            expect(wordCount(value)).toEqual(reference(value));
    });

    it('matches the previous count for every BMP code unit and a long mixed document', () => {
        let sample = '';
        for (let code = 0; code <= 0xFFFF; code++)
            sample += `a${String.fromCharCode(code)}b `;
        const text = sample + '\n\n# 标题\n\n一行 English📝\t\n\n\n'.repeat(10000);
        expect(wordCount(text)).toEqual(reference(text));
    });
});
