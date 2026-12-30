import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { describe, expect, it, vi } from 'vitest';

// The clipboard module pulls in CodeBlockContent → utils/prism which touches
// `window` at import time. Stub the prism shim (same stub as the sibling specs).
vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

vi.mock('../../utils/paste', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../utils/paste')>();
    return {
        ...actual,
        normalizePastedHTML: async (html: string) => html,
    };
});

const Clipboard = (await import('../index')).default;

function makeAnchorBlock(initialText = '', cursor = 0) {
    const block = {
        text: initialText,
        blockName: 'paragraph.content',
        getCursor: () => ({
            start: { offset: cursor },
            end: { offset: cursor },
        }),
        setCursor: vi.fn(),
        getAnchor: () => null,
    };
    return block as unknown as Content;
}

function makeClipboard(options: Record<string, unknown>, anchorBlock: Content, editor = { documentGeneration: 0 }) {
    const clipboard = new Clipboard({ canMutate: true, isBlockInDocument: () => true, options, editor } as unknown as MyRE);
    Object.defineProperty(clipboard, 'selection', {
        get: () => ({
            getTextSelection: () => ({
                isSelectionInSameBlock: true,
                anchor: { block: anchorBlock },
            }),
        }),
    });
    return clipboard;
}

function makePasteEvent() {
    return {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        clipboardData: { getData: () => '', files: [], items: [] },
    } as unknown as ClipboardEvent;
}

describe('pasteHandler image paste — loading placeholder then replace (sub-item 5)', () => {
    it('leaves a matching placeholder untouched when it belongs to a later document', async () => {
        const editor = { documentGeneration: 0 };
        const anchor = makeAnchorBlock();
        const clipboard = makeClipboard({ imageAction: async () => 'assets/stale.png' }, anchor, editor);
        const done = clipboard.pasteImage('/pending.png');
        const placeholder = anchor.text;
        expect(placeholder).toContain('loading-');
        editor.documentGeneration++;
        await done;
        expect(anchor.text).toBe(placeholder);
        expect(anchor.setCursor).toHaveBeenCalledOnce();
    });

    it('inserts a placeholder image BEFORE imageAction resolves, then swaps in the final src', async () => {
        let resolveAction: (src: string) => void = () => {};
        const actionPromise = new Promise<string>((resolve) => {
            resolveAction = resolve;
        });
        const anchorBlock = makeAnchorBlock('', 0);
        // While imageAction is in flight, the anchor must already carry a
        // placeholder image (non-empty) so the user sees a loading state.
        let textWhileLoading: string | null = null;
        const imageAction = vi.fn().mockImplementation(() => {
            textWhileLoading = anchorBlock.text;
            return actionPromise;
        });
        const clipboardFilePath = vi.fn().mockResolvedValue('/abs/photo.png');

        const clipboard = makeClipboard(
            { clipboardFilePath, imageAction },
            anchorBlock,
        );

        const done = clipboard.pasteHandler(makePasteEvent());

        await vi.waitFor(() => expect(imageAction).toHaveBeenCalled());

        expect(anchorBlock.text).toMatch(/!\[[^\]]*\]\([^)]+\)/);

        resolveAction('assets/photo.png');
        await done;

        expect(textWhileLoading).toMatch(/!\[[^\]]*\]\([^)]+\)/);
        expect(anchorBlock.text).toBe('![](assets/photo.png)');
    });
});
