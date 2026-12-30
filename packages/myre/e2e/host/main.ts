/* eslint-disable antfu/no-top-level-await */
import type { ILocale, IMyREOptions, TState } from '@myre/core';
import type Parent from '../../src/block/base/parent';
import {
    CodeBlockLanguageSelector,
    de,
    EmojiSelector,
    en,
    es,
    FootnoteTool,
    fr,
    ImageEditTool,
    ImageResizeBar,
    ImageToolBar,
    InlineFormatToolbar,
    ja,
    ko,
    LinkTools,
    MarkdownToHtml,
    MyRE,
    ParagraphFrontButton,
    ParagraphFrontMenu,
    ParagraphQuickInsertMenu,
    PreviewToolBar,
    pt,
    renderDiagramForExport,
    TableChessboard,
    TableColumnToolbar,
    TableDragBar,
    TableRowColumMenu,
    zhCN,
    zhTW,
} from '@myre/core';
import './style.css';

// Older engines need only grapheme and word segmentation here. The polyfill
// lacks the static methods of the native constructor, so keep its own type.
async function ensureIntlSegmenter(): Promise<void> {
    if (typeof Intl.Segmenter === 'function')
        return;
    const { createIntlSegmenterPolyfill } = await import('intl-segmenter-polyfill/dist/bundled');
    const Segmenter = await createIntlSegmenterPolyfill();
    Object.assign(Intl, { Segmenter });
}
await ensureIntlSegmenter();

// Deterministic mocks: specs assert these exact URLs / delays.
const PICKED_IMAGE_URL = 'https://example.test/picked-image.png';
const UPLOADED_IMAGE_URL = 'https://example.test/uploaded-image.png';
async function imagePathPicker() {
    return PICKED_IMAGE_URL;
}
async function imageAction() {
    return UPLOADED_IMAGE_URL;
}

// Record jumpClick invocations so specs can assert via window.__e2e.linkJumps.
const linkJumps: Array<{ href?: string }> = [];

MyRE.use(EmojiSelector);
MyRE.use(FootnoteTool);
MyRE.use(InlineFormatToolbar);
MyRE.use(ImageEditTool, { imagePathPicker, imageAction });
MyRE.use(ImageToolBar);
MyRE.use(ImageResizeBar);
MyRE.use(CodeBlockLanguageSelector);
MyRE.use(LinkTools, {
    jumpClick: (linkInfo: { href?: string } | null) => {
        linkJumps.push({ href: linkInfo?.href });
    },
});
MyRE.use(ParagraphFrontButton);
MyRE.use(ParagraphFrontMenu);
MyRE.use(TableChessboard);
MyRE.use(TableColumnToolbar);
MyRE.use(ParagraphQuickInsertMenu);
MyRE.use(TableDragBar);
MyRE.use(TableRowColumMenu);
MyRE.use(PreviewToolBar);

const INITIAL_MARKDOWN = `# myRE E2E

A paragraph with **bold**, *italic*, \`code\`, and a [link](https://example.com).

- item one
- item two
`;

// `satisfies` guards against silently-renamed option keys — if `IMyREOptions`
// ever drops `footnote` or `codeBlockLineNumbers`, host fails to compile
// before specs go red. Same pattern as examples/src/main.ts:INITIAL_OPTIONS.
const HOST_OPTIONS = {
    footnote: true,
    codeBlockLineNumbers: true,
} satisfies Partial<IMyREOptions>;

// Rebuilds need a stable parent because destroy() removes the editor root.
const editorParent = document.querySelector<HTMLElement>('.editor-container')!;

function makeEditorNode(): HTMLElement {
    const node = document.createElement('div');
    node.id = 'editor';
    editorParent.appendChild(node);
    return node;
}

function bootMyRE(container: HTMLElement, options: Partial<IMyREOptions>): MyRE {
    const next = new MyRE(container, { markdown: INITIAL_MARKDOWN, ...options });
    next.locale(en);
    next.init();
    return next;
}

const initialContainer = document.querySelector<HTMLElement>('#editor')!;
let myRE = bootMyRE(initialContainer, HOST_OPTIONS);

window.myRE = myRE;
window.MarkdownToHtml = MarkdownToHtml;
window.__e2e = {
    // Resolve the live tree on every call, including after a host rebuild.
    firstContentAt(...path) {
        const page = myRE.editor.scrollPage;
        if (!page)
            throw new Error('MyRE has no mounted page');
        let parent: Parent = page;
        for (const index of path) {
            const child = index === 'last' ? parent.lastChild : parent.find(index);
            if (!child?.isParent())
                throw new Error(`Missing parent block at [${path.join(', ')}]`);
            parent = child;
        }
        const block = parent.firstContentInDescendant();
        if (!block)
            throw new Error(`Missing content block at [${path.join(', ')}]`);
        return block;
    },
    isComposing() {
        const block = myRE.editor.activeContentBlock;
        if (!block)
            return false;
        // This probe covers the protected flag during composition, before the model commits.
        const value: unknown = Reflect.get(block, 'isComposed');
        if (typeof value !== 'boolean')
            throw new TypeError('Expected a boolean isComposed flag on the active block');
        return value;
    },
    linkJumps,
    INITIAL_MARKDOWN,
    PICKED_IMAGE_URL,
    UPLOADED_IMAGE_URL,
    renderDiagramForExport,
    rebuildMyRE: (options: Partial<IMyREOptions> = {}) => {
        myRE.destroy();
        const fresh = makeEditorNode();
        myRE = bootMyRE(fresh, { ...HOST_OPTIONS, ...options });
        window.myRE = myRE;
    },
};

// Toolbar wiring (mirrors the buttons declared in index.html).
const $ = <T extends HTMLElement>(id: string): T => document.querySelector<T>(id)!;

// Keys MUST match the `value` attributes in #language-select (e2e/host/index.html).
const LOCALES: Record<string, ILocale> = {
    'en': en,
    'zh-CN': zhCN,
    'zh-TW': zhTW,
    'ja': ja,
    'ko': ko,
    'es': es,
    'fr': fr,
    'de': de,
    'pt': pt,
};

$<HTMLSelectElement>('#language-select').addEventListener('change', (event) => {
    const locale = LOCALES[(event.target as HTMLSelectElement).value];
    if (locale)
        myRE.locale(locale);
});

$<HTMLButtonElement>('#undo').addEventListener('click', () => myRE.undo());
$<HTMLButtonElement>('#redo').addEventListener('click', () => myRE.redo());

$<HTMLInputElement>('#search').addEventListener('input', (event) => {
    myRE.search((event.target as HTMLInputElement).value, { isRegexp: false });
});
$<HTMLButtonElement>('#previous').addEventListener('click', () => myRE.find('previous'));
$<HTMLButtonElement>('#next').addEventListener('click', () => myRE.find('next'));

$<HTMLButtonElement>('#single').addEventListener('click', () => {
    myRE.replace($<HTMLInputElement>('#replace').value, { isSingle: true, isRegexp: false });
});
$<HTMLButtonElement>('#all').addEventListener('click', () => {
    myRE.replace($<HTMLInputElement>('#replace').value, { isSingle: false, isRegexp: false });
});

$<HTMLButtonElement>('#set-content').addEventListener('click', () => {
    myRE.setContent([{ name: 'paragraph', text: 'set-content fired' }] as TState[]);
});
$<HTMLButtonElement>('#select-all').addEventListener('click', () => myRE.selectAll());
