import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type { Labels } from '../inline/model/types';
import type { Muya } from '../muya';
import { parseInline } from '../inline/parser/lexer';
import { tokensToInlineHtml, tokensToPlainText } from '../inline/projection';
import { getUniqueId } from '../utils';
import { generateGithubSlug } from '../utils/slug';

export interface ITocItem {
    content: string;
    contentHtml: string;
    lvl: number;
    slug: string;
    githubSlug: string;
}

interface IHeadingBlock extends Parent {
    meta: { level: number };
}

const slugCache = new WeakMap<Parent, string>();

export function stableSlug(block: Parent): string {
    let slug = slugCache.get(block);
    if (slug == null) {
        slug = getUniqueId();
        slugCache.set(block, slug);
    }
    return slug;
}

export function getTOC(muya: Muya): ITocItem[] {
    const { scrollPage } = muya.editor;
    if (!scrollPage)
        return [];

    // Headings are tokenized outside a rendered block. Only a document with
    // a heading needs a reference scan here, even on the first edit.
    let labels: Labels | undefined;
    const items: ITocItem[] = [];

    for (const node of scrollPage.children.iterator()) {
        const { blockName } = node;
        if (blockName !== 'atx-heading' && blockName !== 'setext-heading')
            continue;

        const block = node as IHeadingBlock;
        const head = block.children.head as Content | null;
        const text = head?.text ?? '';

        // One token pass feeds both serializations so the outline's shown text
        // and its slug stay in step; `githubSlug` has to match the anchor id the
        // HTML export injects from `heading.textContent`.
        const { cjkEmphasis, superSubScript, footnote, texMathDollars, texMathGfm, texMathSingleBackslash, texMathDoubleBackslash, highlightSyntax, inlineDiff } = muya.options;
        const tokens = parseInline(text, {
            profile: blockName === 'atx-heading' ? 'atx-heading' : 'setext-heading',
            labels: labels ??= muya.editor.inlineEngine.collectReferenceDefinitions(),
            options: { cjkEmphasis, superSubScript, footnote, texMathDollars, texMathGfm, texMathSingleBackslash, texMathDoubleBackslash, highlightSyntax, inlineDiff },
        });

        const content = tokensToPlainText(tokens).trim();
        const contentHtml = tokensToInlineHtml(tokens).trim();

        items.push({
            content,
            contentHtml,
            lvl: block.meta.level,
            slug: stableSlug(block),
            githubSlug: generateGithubSlug(content),
        });
    }

    return items;
}
