import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type { Labels } from '../inline/model/types';
import type { MyRE } from '../myre';
import { INLINE_FEATURE_KEYS } from '../inline/parser/features';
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

interface IHeadingText {
    source: string;
    profile: 'atx-heading' | 'setext-heading';
    syntax: string;
    content: string;
    contentHtml: string;
    githubSlug: string;
}

const slugCache = new WeakMap<Parent, string>();
const headingText = new WeakMap<Parent, IHeadingText>();

export function stableSlug(block: Parent): string {
    let slug = slugCache.get(block);
    if (slug == null) {
        slug = getUniqueId();
        slugCache.set(block, slug);
    }
    return slug;
}

export function getTOC(myRE: MyRE): ITocItem[] {
    const { scrollPage } = myRE.editor;
    if (!scrollPage)
        return [];

    let syntax: string | undefined;
    let labels: Labels | undefined;
    const items: ITocItem[] = [];

    for (const node of scrollPage.children.iterator()) {
        const { blockName } = node;
        if (blockName !== 'atx-heading' && blockName !== 'setext-heading')
            continue;

        const block = node as IHeadingBlock;
        const head = block.children.head as Content | null;
        const text = head?.text ?? '';

        // Body edits leave most headings intact. Options can change in place,
        // and an active heading can change before the transaction commits.
        syntax ??= JSON.stringify(INLINE_FEATURE_KEYS.map(key => myRE.options[key]));
        let title = headingText.get(block);
        if (!title || title.source !== text || title.profile !== blockName || title.syntax !== syntax) {
            // A definition outside this heading may change how brackets parse.
            // Always resolve these against the current transaction candidate.
            const needsLabels = text.includes('[');
            if (needsLabels)
                labels ??= myRE.editor.inlineEngine.collectReferenceDefinitions();
            const tokens = parseInline(text, { profile: blockName, labels, options: myRE.options });
            const content = tokensToPlainText(tokens).trim();
            title = {
                source: text,
                profile: blockName,
                syntax,
                content,
                contentHtml: tokensToInlineHtml(tokens).trim(),
                githubSlug: generateGithubSlug(content),
            };
            if (needsLabels)
                headingText.delete(block);
            else
                headingText.set(block, title);
        }

        // Callers own each result. The outline key belongs to the block,
        // while the export anchor follows the rendered heading text.
        items.push({
            content: title.content,
            contentHtml: title.contentHtml,
            lvl: block.meta.level,
            slug: stableSlug(block),
            githubSlug: title.githubSlug,
        });
    }

    return items;
}
