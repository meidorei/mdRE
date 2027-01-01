import type { MarkedExtension } from 'marked';
import { Marked, Tokenizer } from 'marked';
import longBlocks from './longBlocks';

/** A following paragraph can also be the definition's optional title. */
export function definitionBeforeText(previous: string, next: string): boolean {
    if (!/^ {0,3}\[/.test(previous) || !previous.includes(']:'))
        return false;
    const first = new Marked(referenceDefinitionTabs(), longBlocks()).lexer(`${previous}\n${next}`)[0];
    return first?.type === 'def' && first.raw.replace(/\n+$/, '') === previous;
}

export default function referenceDefinitionTabs(): MarkedExtension {
    return {
        tokenizer: {
            def(src) {
                if (!/^ {0,3}\[/.test(src))
                    return false;

                // Marked 18.1.3 accepts only spaces at definition separators (#5968).
                // Keep its grammar and validation without rewriting tabs in titles or raw source.
                const { rules } = this;
                const tokenizer = new Tokenizer(this.options);
                tokenizer.rules = {
                    ...rules,
                    block: {
                        ...rules.block,
                        def: new RegExp(rules.block.def.source.replace(/ (?=[*+])/g, '[ \\t]'), rules.block.def.flags),
                    },
                };
                return tokenizer.def(src) ?? false;
            },
        },
    };
}
