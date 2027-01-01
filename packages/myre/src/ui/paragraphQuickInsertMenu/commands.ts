import type { IMyREOptions } from '../../types';
import type { MenuIcon } from '../formatIcons';
import type { IQuickInsertMenuItem } from './config';
import footnoteIcon from '../../assets/icons/footnote/2.png';
import { FORMAT_MARKER_MAP, FORMAT_TAG_MAP } from '../../config';
import { linkSyntaxIcons } from '../formatIcons';
import formatTools from '../inlineFormatToolbar/config';
import { MENU_CONFIG } from './config';

export type QuickItem = IQuickInsertMenuItem['children'][number];

function format(label: string): QuickItem {
    const { icon, tooltip, shortcut } = formatTools.find(tool => tool.type === label)!;
    const tag = FORMAT_TAG_MAP[label];
    const marker = FORMAT_MARKER_MAP[label];
    const [before, after] = tag
        ? [tag.open, tag.close]
        : marker ? [marker, marker] : [label === 'image' ? '![](' : '[](', ')'];
    const subTitle = `${before}…${after}`;
    return { title: tooltip, label, icon, shortCut: shortcut, subTitle, inline: true, template: [before, after] };
}

function snippet(label: string, title: string, glyph: MenuIcon, before: string, after: string, inline = true): QuickItem {
    const asset = label.startsWith('footnote') ? footnoteIcon : '';
    return {
        label,
        title,
        glyph: typeof glyph === 'string' ? glyph : undefined,
        icon: typeof glyph === 'string' ? asset : glyph,
        subTitle: after ? `${before}…${after}` : before,
        inline,
        template: [before, after],
    };
}

// The front menu shares MENU_CONFIG. Only the slash menu can insert inline text.
const inlineFormats: IQuickInsertMenuItem = {
    name: 'Inline formats',
    children: [
        ...['link', 'image', 'strong', 'em', 'del', 'u', 'mark', 'inline_code', 'inline_math'].map(format),
        snippet('sup', 'Superscript', 'x²', FORMAT_TAG_MAP.sup.open, FORMAT_TAG_MAP.sup.close),
        snippet('sub', 'Subscript', 'x₂', FORMAT_TAG_MAP.sub.open, FORMAT_TAG_MAP.sub.close),
    ],
};

const moreSyntax: IQuickInsertMenuItem = {
    name: 'More syntax',
    children: [
        snippet('kbd', 'Keyboard key', '⌨', '<kbd>', '</kbd>'),
        snippet('emoji', 'Emoji', '☺', ':', ':'),
        snippet('hard-break', 'Hard break', '↵', '  \n', ''),
        snippet('auto-link', 'Autolink', linkSyntaxIcons.autoLink, '<', '>'),
        snippet('anchor-link', 'Anchor link', linkSyntaxIcons.anchorLink, '[](#', ')'),
        snippet('reference-link', 'Reference link', linkSyntaxIcons.referenceLink, '[', '][]'),
        snippet('reference-image', 'Reference image', linkSyntaxIcons.referenceImage, '![', '][]'),
        snippet('link-definition', 'Link definition', linkSyntaxIcons.linkDefinition, '[', ']: ', false),
        snippet('footnote', 'Footnote reference', '', '[^', ']'),
        snippet('footnote-definition', 'Footnote definition', '', '[^', ']: ', false),
        snippet('diff-add', 'Inline addition', '+', '{+', '+}'),
        snippet('diff-del', 'Inline deletion', '−', '{-', '-}'),
        snippet('toc', 'Table of contents', '☷', '[TOC]', '', false),
        { label: 'multiline-quote', title: 'Multiline quote', glyph: '»', icon: '', subTitle: '>>>\n…\n>>>' },
        { label: 'alpha-list', title: 'Alphabetical list', glyph: 'a.', icon: '', subTitle: 'a. …' },
        { label: 'roman-list', title: 'Roman numeral list', glyph: 'i.', icon: '', subTitle: 'i. …' },
        { label: 'auto-list', title: 'Automatic numbering', glyph: '#.', icon: '', subTitle: '#. …' },
    ],
};

export function slashSections(inText: boolean): IQuickInsertMenuItem[] {
    const [basic, headings, ...rest] = MENU_CONFIG;
    return inText
        ? [inlineFormats, ...MENU_CONFIG, moreSyntax]
        : [basic, inlineFormats, headings, ...rest, moreSyntax];
}

function wrap(item: QuickItem, before: string, after = before): QuickItem {
    return { ...item, template: [before, after], subTitle: `${before}…${after}` };
}

function inlineMath(item: QuickItem, options: IMyREOptions) {
    if (options.texMathDollars)
        return item;
    if (options.texMathGfm)
        return wrap(item, '$`', '`$');
    if (options.texMathSingleBackslash)
        return wrap(item, '\\(', '\\)');
    if (options.texMathDoubleBackslash)
        return wrap(item, '\\\\(', '\\\\)');
    return null;
}

const extensionOptions: Partial<Record<string, keyof IMyREOptions>> = {
    'multiline-quote': 'multilineBlockquote',
    'alpha-list': 'fancyLists',
    'roman-list': 'fancyLists',
    'auto-list': 'fancyLists',
    'footnote': 'footnote',
    'footnote-definition': 'footnote',
    'diff-add': 'inlineDiff',
    'diff-del': 'inlineDiff',
};

export function withSyntaxOptions(item: QuickItem, options: IMyREOptions): QuickItem | null {
    const setting = extensionOptions[item.label];
    if (setting && !options[setting])
        return null;
    switch (item.label) {
        case 'inline_math':
            return inlineMath(item, options);
        case 'mark':
            if (options.highlightSyntax)
                return wrap(item, '==');
            return options.disableHtml ? null : item;
        case 'sub':
        case 'sup':
            if (!options.disableHtml)
                return item;
            return options.superSubScript ? wrap(item, item.label === 'sup' ? '^' : '~') : null;
        case 'u':
        case 'kbd':
            return options.disableHtml ? null : item;
        default:
            return item;
    }
}
