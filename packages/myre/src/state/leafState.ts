import type { IFenceLine } from '../utils';
import type { Heading } from '../utils/marked/types';
import type { IAtxHeadingState, IFrontmatterState, IMathBlockState, ISetextHeadingState, TState } from './types';
import { firstWordOfInfo, parseFenceLine } from '../utils';
import { createDiagramState, diagramTypeOfLang } from '../utils/diagram/fence';

// Both parsers must construct the same states, including the original syntax.
export function buildFrontMatterState(lang: string, style: string, text: string): IFrontmatterState {
    return {
        name: 'frontmatter',
        meta: { lang, style },
        text: text.replace(/^\s+/, '').replace(/\s$/, ''),
    };
}

export function buildMathState(text: string, mathStyle = ''): IMathBlockState {
    return { name: 'math-block', text: text.trim(), meta: { mathStyle } };
}

export function buildHeadingState(token: Pick<Heading, 'raw' | 'headingStyle' | 'depth'>): IAtxHeadingState | ISetextHeadingState {
    const { headingStyle, depth } = token;
    const raw = token.raw.replace(/\n+$/, '');
    if (headingStyle === 'atx') {
        return {
            name: 'atx-heading',
            meta: { level: depth },
            text: raw,
        };
    }

    const underlineStart = raw.lastIndexOf('\n');
    return {
        name: 'setext-heading',
        meta: { level: depth },
        text: raw.slice(0, underlineStart),
        syntax: { underline: raw.slice(underlineStart + 1) },
    };
}

interface ICodeInput {
    raw: string;
    text: string;
    lang?: string;
    codeBlockStyle?: 'fenced' | 'indented';
}

// Recheck both runs before trusting a span. Only the opening width is
// stored in the document, just as it is in the full lexer.
export function isFenceClose(line: string, opening: IFenceLine): boolean {
    const closing = parseFenceLine(line);
    return closing?.fenceChar === opening.fenceChar
        && closing.fenceLength >= opening.fenceLength
        && /^ *$/.test(closing.info);
}

export function buildCodeState(
    token: ICodeInput,
    trimUnnecessaryCodeBlockEmptyLines: boolean,
): TState {
    const { codeBlockStyle, text, lang: infoString = '', raw = '' } = token;
    // marked >=17 appends a trailing newline to indented code text
    // (fenced text has none); strip it so indented blocks round-trip.
    const codeText = codeBlockStyle === 'indented' ? text.replace(/\n$/, '') : text;
    // Read the opening fence itself so its character (` or ~) and
    // run length both survive the round trip (CommonMark §4.5).
    const fence = parseFenceLine(raw);
    const { fenceLength, fenceChar } = fence ?? {};
    // Preserve info-string attributes; diagram detection uses only the first word.
    const info = (infoString || '').trim();
    const lang = firstWordOfInfo(info);

    let value = codeText;
    // Fix: #1265.
    if (
        trimUnnecessaryCodeBlockEmptyLines
        && (value.endsWith('\n') || value.startsWith('\n'))
    ) {
        value = value.replace(/\n+$/, '').replace(/^\n+/, '');
    }

    const diagramType = diagramTypeOfLang(lang);
    if (diagramType)
        return createDiagramState(diagramType, value);

    // walkTokens adds 'fenced', which marked's declared codeBlockStyle type omits.
    const isFenced = codeBlockStyle === 'fenced';
    return {
        name: 'code-block' as const,
        meta: {
            type: isFenced ? 'fenced' : 'indented',
            lang: info,
            ...(isFenced && fenceLength && fenceLength > 3 ? { fenceLength } : {}),
            ...(isFenced ? { fenceChar: fenceChar ?? '`' } : {}),
        },
        text: value,
    };
}
