// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// The diagram renderer (`utils/diagram` default export) dynamically imports
// heavy renderer packages (mermaid / vega) that don't load under happy-dom.
// Mock it so the diagram-theme pass-through tests below can assert the renderer
// is re-invoked with the switched theme on forceRender. The non-diagram tests
// never call loadRenderer, so the mock is inert for them.
const loadRendererMock = vi.fn();
vi.mock('../utils/diagram', () => ({
    default: (...args: unknown[]) => loadRendererMock(...args),
}));

// Coverage for the runtime option API added for the muyajs -> @myre/core
// migration: setOptions / setListIndentation. Every
// desktop Preferences toggle depends on options updating live. setOptions with
// forceRender re-renders from current state (so render-affecting options take
// effect) WITHOUT clearing undo history, and preserves the document content.

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    loadRendererMock.mockReset();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

describe('myRE runtime options', () => {
    it('setOptions merges into myRE.options', () => {
        const myRE = bootMyRE('hello\n');
        myRE.setOptions({ footnote: true, superSubScript: false });
        expect(myRE.options.footnote).toBe(true);
        expect(myRE.options.superSubScript).toBe(false);
    });

    it('setOptions with forceRender preserves the document content', () => {
        const myRE = bootMyRE('# Heading\n\nsome text\n');
        const before = myRE.getMarkdown();
        myRE.setOptions({ footnote: true }, true);
        // A forced re-render rebuilds the block tree from current state, so the
        // serialized document is unchanged.
        expect(myRE.getMarkdown()).toBe(before);
    });

    it('setOptions with forceRender does not clear the undo history', async () => {
        const myRE = bootMyRE('one\n');
        myRE.editor.activeContentBlock = myRE.editor.scrollPage!.firstContentInDescendant()!;
        // Make an edit so the undo stack is non-empty.
        myRE.insertParagraph();
        await vi.waitFor(() => {
            expect(myRE.getState().length).toBe(2);
            expect(myRE.editor.history.canUndo()).toBe(true);
        });

        // A forced re-render rebuilds the tree via ScrollPage.updateState, which
        // uses the 'api' source (no json-change dispatch), so it neither clears
        // the history (unlike setContent) nor pollutes it with re-render ops.
        myRE.setOptions({ footnote: true }, true);

        expect(myRE.editor.history.canUndo()).toBe(true);
    });

    it.each([
        { option: 'texMathDollars' as const, markdown: '$$\nx\n$$', before: 'paragraph', after: 'math-block' },
        { option: 'githubAlerts' as const, markdown: '> [!NOTE]\n> Body', before: 'block-quote', after: 'github-alert' },
    ])('$option reparses only when forceRender is requested, without changing history', ({ option, markdown, before, after }) => {
        const myRE = bootMyRE('Before');
        myRE.setOptions({ [option]: false }, true);
        myRE.setContent(markdown);
        myRE.replaceContent(`${markdown}\n\nTail`);
        const history = myRE.getHistory();
        expect(history.stack.undo).toHaveLength(1);
        myRE.setOptions({ [option]: true });
        expect(myRE.getState()[0].name).toBe(before);
        myRE.setOptions({ [option]: true }, true);
        expect(myRE.getState()[0].name).toBe(after);
        expect(myRE.getHistory()).toEqual(history);
    });

    it('setOptions reflects spellcheckEnabled on the container', () => {
        const myRE = bootMyRE('x\n');
        myRE.setOptions({ spellcheckEnabled: true });
        expect(myRE.domNode.getAttribute('spellcheck')).toBe('true');
        myRE.setOptions({ spellcheckEnabled: false });
        expect(myRE.domNode.getAttribute('spellcheck')).toBe('false');
    });

    it('setListIndentation updates options and preserves content', () => {
        const myRE = bootMyRE('- a\n- b\n');
        const before = myRE.getMarkdown();
        myRE.setListIndentation(2);
        expect(myRE.options.listIndentation).toBe(2);
        expect(myRE.getMarkdown()).toBe(before);
    });

    // Regression: getMarkdown() must serialize nested lists using the live
    // `listIndentation` option. The legacy muyajs engine threaded it
    // (muyajs/lib/index.js getMarkdown -> new ExportMarkdown(blocks,
    // listIndentation, ...)), but the migrated JSONState.getMarkdownFromState
    // constructed `new StateToMarkdown()` with no options, so it always fell
    // back to the 1-space default and the desktop Preferences toggle had zero
    // effect on source mode / saved files. A flat list (the test above) can't
    // catch this — only a nested list exposes the indentation width.
    it('setListIndentation drives the serialized nested-list indentation', () => {
        const myRE = bootMyRE('- a\n  - b\n');
        // Default listIndentation = 1 -> nested bullet at marker width (2).
        expect(myRE.getMarkdown()).toBe('- a\n  - b\n');

        // listIndentation = 4 -> marker width (2) + (4 - 1) = 5 spaces.
        myRE.setListIndentation(4);
        expect(myRE.getMarkdown()).toBe('- a\n     - b\n');
    });

    it('setOptions writes typography as --mu-* custom properties on the root', () => {
        const myRE = bootMyRE('x\n');
        myRE.setOptions({
            fontSize: 18,
            lineHeight: 1.8,
            editorFontFamily: 'Inter',
            codeFontSize: 13,
            codeFontFamily: 'Fira Code',
        });
        const { style } = myRE.domNode;
        expect(style.getPropertyValue('--mu-font-size')).toBe('18px');
        expect(style.getPropertyValue('--mu-line-height')).toBe('1.8');
        expect(style.getPropertyValue('--mu-font-family')).toBe('Inter');
        expect(style.getPropertyValue('--mu-code-font-size')).toBe('13px');
        expect(style.getPropertyValue('--mu-code-font-family')).toBe('Fira Code');
    });

    it('setOptions toggles the .mu-code-wrap class', () => {
        const myRE = bootMyRE('x\n');
        myRE.setOptions({ wrapCodeBlocks: true });
        expect(myRE.domNode.classList.contains('mu-code-wrap')).toBe(true);
        myRE.setOptions({ wrapCodeBlocks: false });
        expect(myRE.domNode.classList.contains('mu-code-wrap')).toBe(false);
    });

    it('construction applies typography options onto the root', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const myRE = new MyRE(host, {
            fontSize: 20,
            codeFontSize: 12,
            wrapCodeBlocks: true,
        } as ConstructorParameters<typeof MyRE>[1]);
        myRE.init();
        bootedHosts.push(myRE.domNode);
        expect(myRE.domNode.style.getPropertyValue('--mu-font-size')).toBe('20px');
        expect(myRE.domNode.style.getPropertyValue('--mu-code-font-size')).toBe('12px');
        expect(myRE.domNode.classList.contains('mu-code-wrap')).toBe(true);
    });
});

// Render-affecting options: the inline renderer (`InlineEngine.tokenizer`)
// reads `myRE.options` live on every render pass, so superSubScript governs
// whether `^x^` / `~x~` are tokenized into <sup>/<sub> or left as literal
// text. The serialized markdown is identical either way (the markers stay in
// the source); the option only changes the rendered DOM, so these are asserted
// against the rendered tree, not getMarkdown().
describe('myRE render-affecting options', () => {
    function bootMyREWith(markdown: string, options: Record<string, unknown>): MyRE {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const myRE = new MyRE(host, { markdown, ...options } as ConstructorParameters<typeof MyRE>[1]);
        myRE.init();
        bootedHosts.push(myRE.domNode);
        return myRE;
    }

    it('superSubScript:false renders literal ^sup^ (no <sup> element)', async () => {
        const myRE = bootMyREWith('^sup^\n', { superSubScript: false });
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

        expect(myRE.domNode.querySelectorAll('sup').length).toBe(0);
        expect(myRE.domNode.textContent).toContain('^sup^');
        // The source markdown is unchanged — the option only governs rendering.
        expect(myRE.getMarkdown()).toBe('^sup^\n');
    });

    it('superSubScript:true renders a <sup> element for ^sup^', async () => {
        const myRE = bootMyREWith('^sup^\n', { superSubScript: true });
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

        expect(myRE.domNode.querySelectorAll('sup').length).toBe(1);
        // The marker is preserved in the serialized markdown regardless.
        expect(myRE.getMarkdown()).toBe('^sup^\n');
    });

    it('setOptions superSubScript with forceRender toggles the <sup> live', async () => {
        const myRE = bootMyREWith('^sup^\n', { superSubScript: true });
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(myRE.domNode.querySelectorAll('sup').length).toBe(1);

        myRE.setOptions({ superSubScript: false }, true);
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(myRE.domNode.querySelectorAll('sup').length).toBe(0);
        expect(myRE.domNode.textContent).toContain('^sup^');

        myRE.setOptions({ superSubScript: true }, true);
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(myRE.domNode.querySelectorAll('sup').length).toBe(1);
    });

    it('setOptions highlightSyntax toggles ==text== → <mark> live', async () => {
        const myRE = bootMyREWith('==hi==\n', {});
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(myRE.domNode.querySelectorAll('mark').length).toBe(0);
        expect(myRE.domNode.textContent).toContain('==hi==');

        myRE.setOptions({ highlightSyntax: true }, true);
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(myRE.domNode.querySelectorAll('mark').length).toBe(1);
        expect(myRE.getMarkdown()).toBe('==hi==\n');

        myRE.setOptions({ highlightSyntax: false }, true);
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(myRE.domNode.querySelectorAll('mark').length).toBe(0);
    });

    it('frontmatterType:false drives the option onto myRE.options', () => {
        const myRE = bootMyREWith('body\n', {});
        myRE.setOptions({ frontmatterType: '+' });
        expect(myRE.options.frontmatterType).toBe('+');
    });

    // CHARACTERIZATION: setOptions({ frontmatterType }, forceRender) does NOT
    // retroactively rewrite an existing frontmatter block's fences. The
    // serializer (`serializeFrontMatter`) keys off the BLOCK's own
    // `meta.lang`/`meta.style` (baked in at parse time), and `_forceRender`
    // rebuilds the tree from the unchanged state, so a YAML (`---`) block stays
    // YAML even after switching the option to TOML (`+`). The option only
    // affects NEWLY inserted frontmatter (`insertFrontMatterAtStart`).
    it('setOptions({frontmatterType}, true) does NOT rewrite existing frontmatter fences', async () => {
        const myRE = bootMyREWith('---\ntitle: hi\n---\n\nbody\n', {});
        const before = myRE.getMarkdown();
        expect((myRE.getState()[0] as { meta: { lang: string } }).meta.lang).toBe('yaml');

        myRE.setOptions({ frontmatterType: '+' }, true);
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

        // The fences are still `---` (yaml), NOT `+++` (toml) — the existing
        // block's meta is unchanged by the option switch.
        expect(myRE.getMarkdown()).toBe(before);
        expect(myRE.getMarkdown().startsWith('---\n')).toBe(true);
        expect((myRE.getState()[0] as { meta: { lang: string } }).meta.lang).toBe('yaml');
    });

    it('frontmatterType set via setOptions applies to NEWLY inserted frontmatter', async () => {
        const myRE = bootMyREWith('body\n', {});
        myRE.setOptions({ frontmatterType: '+' });
        // Place the cursor so updateParagraph has a target block.
        myRE.editor.activeContentBlock = myRE.editor.scrollPage!.firstContentInDescendant()!;
        myRE.updateParagraph('front-matter');

        await vi.waitFor(() => {
            expect(myRE.getState()[0].name).toBe('frontmatter');
        });

        // The freshly inserted block follows the updated option: TOML `+++`.
        expect((myRE.getState()[0] as { meta: { lang: string } }).meta.lang).toBe('toml');
        expect(myRE.getMarkdown().startsWith('+++\n')).toBe(true);
    });
});

// Diagram-theme options (mermaidTheme / vegaTheme) are render-affecting but NOT
// parse-affecting: a forceRender rebuilds the block tree from the unchanged
// state, and DiagramPreview.update() reads `myRE.options.{mermaid,vega}Theme`
// live on every render pass. This mirrors editor.vue's theme watcher
// (src/renderer/src/components/editorWithTabs/editor.vue), which on a dark theme
// calls setOptions({mermaidTheme:'dark',vegaTheme:'dark'}, true) and otherwise
// setOptions({mermaidTheme:'default',vegaTheme:'latimes'}, true).
describe('myRE diagram-theme options', () => {
    function bootMyREWith(markdown: string, options: Record<string, unknown>): MyRE {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const myRE = new MyRE(host, { markdown, ...options } as ConstructorParameters<typeof MyRE>[1]);
        myRE.init();
        bootedHosts.push(myRE.domNode);
        return myRE;
    }

    it('setOptions propagates mermaidTheme / vegaTheme onto myRE.options and forceRender preserves content', () => {
        const myRE = bootMyRE('```vega-lite\n{"mark":"bar"}\n```\n');
        const before = myRE.getMarkdown();

        // Dark theme: matches editor.vue's /dark/i branch.
        myRE.setOptions({ mermaidTheme: 'dark', vegaTheme: 'dark' }, true);
        expect(myRE.options.mermaidTheme).toBe('dark');
        expect(myRE.options.vegaTheme).toBe('dark');
        expect(myRE.getMarkdown()).toBe(before);

        // Light theme: matches editor.vue's else branch.
        myRE.setOptions({ mermaidTheme: 'default', vegaTheme: 'latimes' }, true);
        expect(myRE.options.mermaidTheme).toBe('default');
        expect(myRE.options.vegaTheme).toBe('latimes');
        expect(myRE.getMarkdown()).toBe(before);
    });

    it('setOptions vegaTheme with forceRender re-invokes the diagram renderer with the switched theme', async () => {
        const render = vi.fn();
        loadRendererMock.mockResolvedValue(render);

        const myRE = bootMyREWith('```vega-lite\n{"mark":"bar"}\n```\n', { vegaTheme: 'latimes' });

        // Initial render reads the boot-time vegaTheme.
        await vi.waitFor(() => {
            expect(render).toHaveBeenCalled();
            expect(render.mock.lastCall![2]).toMatchObject({ theme: 'latimes', ast: true });
        });
        render.mockClear();

        // Switching the option + forceRender rebuilds the diagram block, whose
        // preview re-runs the renderer reading the now-dark vegaTheme live.
        myRE.setOptions({ vegaTheme: 'dark' }, true);

        await vi.waitFor(() => {
            expect(render).toHaveBeenCalled();
            expect(render.mock.lastCall![2]).toMatchObject({ theme: 'dark', ast: true });
        });
    });
});
