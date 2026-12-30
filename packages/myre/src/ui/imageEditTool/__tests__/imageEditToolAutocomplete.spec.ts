// @vitest-environment happy-dom
import type { MyRE } from '../../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageEditTool } from '..';
import EventCenter from '../../../event';

// Verifies the ImageEditTool ↔ ImagePathPicker wiring: as the user types in
// the image src input, the tool should call the host's `imagePathAutoComplete`
// hook and re-dispatch the result through the `myre-image-picker` event that
// the floating picker subscribes to.
//
// We run BaseFloat for real (so the src input is actually rendered) but mock
// the slice of MyRE the tool touches. We do NOT call init() or build a block
// tree — the src input render path only needs i18n + the myre-image-selector
// payload.

function makeFakeMyRE(imagePathAutoComplete?: (src: string) => Promise<unknown[]>) {
    const eventCenter = new EventCenter();
    const editor = { documentGeneration: 0, inlineEngine: { setImagePreview: vi.fn() } };
    const editorDomNode = document.createElement('div');
    const editorWrapper = document.createElement('div');
    editorWrapper.appendChild(editorDomNode);
    document.body.appendChild(editorWrapper);

    const myRE = {
        domNode: editorDomNode,
        eventCenter,
        editor,
        isBlockInDocument: () => true,
        i18n: { t: (s: string) => s },
        ui: { shownFloat: new Set() },
        options: { imagePathAutoComplete },
    } as unknown as MyRE;

    return { myRE, eventCenter, editor };
}

function stubReference(): HTMLElement {
    const el = document.createElement('span');
    el.getBoundingClientRect = () =>
        ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => '' }) as DOMRect;
    document.body.appendChild(el);
    return el;
}

function openTool(eventCenter: EventCenter, src: string) {
    const block = { replaceImage: vi.fn() };
    eventCenter.emit('myre-image-selector', {
        block,
        reference: stubReference(),
        imageInfo: { imageId: 'id', token: { attrs: { src, alt: '', title: '' } } },
    });
    return block;
}

async function nextTick() {
    await new Promise(resolve => setTimeout(resolve, 0));
}

describe('imageEditTool — imagePathAutoComplete wiring', () => {
    let tool: ImageEditTool;

    beforeEach(() => {
        document.body.innerHTML = '';
    });

    afterEach(() => {
        tool?.hide();
        vi.restoreAllMocks();
    });

    it('calls imagePathAutoComplete with the current src value and dispatches myre-image-picker on keyup', async () => {
        const suggestions = [{ text: 'photo.png', iconClass: 'icon-image' }];
        const autocomplete = vi.fn().mockResolvedValue(suggestions);
        const { myRE, eventCenter } = makeFakeMyRE(autocomplete);
        tool = new ImageEditTool(myRE, { imagePathAutoComplete: autocomplete } as never);

        const pickerEvents: unknown[] = [];
        eventCenter.subscribe('myre-image-picker', (payload: unknown) => {
            pickerEvents.push(payload);
        });

        openTool(eventCenter, '/some/dir/ph');

        const input = tool.container!.querySelector('input.src') as HTMLInputElement;
        expect(input).not.toBeNull();

        input.dispatchEvent(new KeyboardEvent('keyup', { key: 'h' }));
        await nextTick();

        expect(autocomplete).toHaveBeenCalledWith('/some/dir/ph');
        expect(pickerEvents.length).toBe(1);
        const payload = pickerEvents[0] as { list: unknown[]; reference: HTMLElement; cb: (item: { text: string }) => void };
        expect(payload.list).toEqual(suggestions);
        expect(payload.reference).toBe(input);
        input.value = '/edited/dir/ph';
        payload.cb(suggestions[0]);
        expect(input.value).toBe('/edited/dir/photo.png');
    });

    it('does not open a pending suggestion list or apply a previous suggestion in a new document', async () => {
        const autocomplete = vi.fn().mockResolvedValue([{ text: 'photo.png', iconClass: 'icon-image' }]);
        const { myRE, eventCenter, editor } = makeFakeMyRE(autocomplete);
        tool = new ImageEditTool(myRE, { imagePathAutoComplete: autocomplete });
        const picker = vi.fn();
        eventCenter.subscribe('myre-image-picker', picker);
        openTool(eventCenter, '/some/dir/ph');
        const input = tool.container!.querySelector<HTMLInputElement>('input.src')!;
        input.dispatchEvent(new KeyboardEvent('keyup', { key: 'h' }));
        await nextTick();
        expect(picker).toHaveBeenCalledOnce();
        editor.documentGeneration++;
        picker.mock.calls[0][0].cb({ text: 'photo.png' });
        expect(input.value).toBe('/some/dir/ph');
        input.dispatchEvent(new KeyboardEvent('keyup', { key: 'h' }));
        editor.documentGeneration++;
        await nextTick();
        expect(autocomplete).toHaveBeenCalledTimes(2);
        expect(picker).toHaveBeenCalledOnce();
    });

    it.each([true, false])('applies a native file selection only in its original document (replaced=%s)', async (replaced) => {
        const { myRE, eventCenter, editor } = makeFakeMyRE();
        const imagePathPicker = vi.fn(async () => '/new.png');
        tool = new ImageEditTool(myRE, { imagePathPicker });
        const block = openTool(eventCenter, '/old.png');
        tool.container!.querySelector<HTMLElement>('ul.header li span')!.click();
        tool.container!.querySelector<HTMLElement>('button.select')!.click();
        expect(imagePathPicker).toHaveBeenCalledOnce();
        if (replaced)
            editor.documentGeneration++;
        await nextTick();
        expect(block.replaceImage).toHaveBeenCalledTimes(replaced ? 0 : 1);
    });

    it('ignores a late image upload instead of caching its preview for another document', async () => {
        const { myRE, eventCenter, editor } = makeFakeMyRE();
        const imageAction = vi.fn(async () => 'assets/image.png');
        tool = new ImageEditTool(myRE, { imageAction });
        const block = openTool(eventCenter, '/local.png');
        tool.container!.querySelector<HTMLElement>('button.link')!.click();
        expect(imageAction).toHaveBeenCalledOnce();
        expect(block.replaceImage).toHaveBeenCalledOnce();
        editor.documentGeneration++;
        await nextTick();
        expect(editor.inlineEngine.setImagePreview).not.toHaveBeenCalled();
        expect(block.replaceImage).toHaveBeenCalledOnce();
    });

    it('does not call imagePathAutoComplete when the hook is absent', async () => {
        const { myRE, eventCenter } = makeFakeMyRE(undefined);
        tool = new ImageEditTool(myRE);

        const pickerSpy = vi.fn();
        eventCenter.subscribe('myre-image-picker', pickerSpy);

        openTool(eventCenter, '/some/dir/ph');
        const input = tool.container!.querySelector('input.src') as HTMLInputElement;
        input.dispatchEvent(new KeyboardEvent('keyup', { key: 'h' }));
        await nextTick();

        expect(pickerSpy).not.toHaveBeenCalled();
    });
});
