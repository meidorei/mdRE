// @vitest-environment happy-dom

import type Format from '../format';
import { afterEach, expect, it, vi } from 'vitest';
import { bootMuya, useMuyaHarness } from '../../../__tests__/muyaHarness';
import * as lexer from '../../../inline/parser/lexer';
import { getNodeAndOffset } from '../../../selection/dom';

afterEach(() => vi.restoreAllMocks());
useMuyaHarness();

function moveNativeCaret(block: Format, offset: number) {
    const point = getNodeAndOffset(block.domNode!, offset);
    document.getSelection()!.collapse(point.node, point.offset);
    block.muya.editor.selection.syncTextSelection();
}

it('still detects a token exit after reading the current native selection', () => {
    const muya = bootMuya('**hello**bar\n');
    const block = muya.editor.scrollPage!.firstContentInDescendant()! as Format;
    block.setCursor(6, 6, true);
    moveNativeCaret(block, 12);
    const state = muya.getSelectionState();
    expect(state?.kind).toBe('text');
    if (state?.kind === 'text')
        expect(state.anchor.offset).toBe(12);

    vi.spyOn(block.domNode!, 'querySelector').mockImplementation(() => {
        throw new Error('Render decisions must not inspect the DOM');
    });
    expect(block.checkNeedRender()).toBe(true);
});

it('repaints on keyup after native synchronization and then advances the applied endpoints', () => {
    const muya = bootMuya('**hello**bar\n');
    const block = muya.editor.scrollPage!.firstContentInDescendant()! as Format;
    block.setCursor(6, 6, true);
    moveNativeCaret(block, 12);
    const update = vi.spyOn(block, 'update');

    block.keyupHandler();

    expect(update).toHaveBeenCalledTimes(1);
    expect(block.checkNeedRender()).toBe(false);
});

it('does not repaint a plain-text caret movement', () => {
    const muya = bootMuya('hello world\n');
    const block = muya.editor.scrollPage!.firstContentInDescendant()! as Format;
    block.setCursor(6, 6, true);
    moveNativeCaret(block, 11);
    const update = vi.spyOn(block, 'update');

    block.keyupHandler();

    expect(update).not.toHaveBeenCalled();
    expect(block.getCursor()?.anchor.offset).toBe(11);
});

function inputAt(block: Format, offset: number, data: string) {
    block.setCursor(offset, offset);
    // Model the browser's plaintext edit before dispatching the input event.
    const node = document.createTextNode(block.text.slice(0, offset) + data + block.text.slice(offset));
    block.domNode!.replaceChildren(node);
    document.getSelection()!.collapse(node, offset + data.length);
    block.inputHandler(new InputEvent('input', { inputType: 'insertText', data }));
    block.muya.flush();
}

it('keeps plain input out of the inline profile without forcing a repaint', () => {
    const muya = bootMuya('中文😀\n');
    const block = muya.editor.scrollPage!.firstContentInDescendant()! as Format;
    const parse = vi.spyOn(lexer, 'parseInline');
    const update = vi.spyOn(block, 'update');
    inputAt(block, 4, '文');
    expect(block.text).toBe('中文😀文');
    expect(block.getCursor()?.anchor.offset).toBe(5);
    expect(update).not.toHaveBeenCalled();
    expect(parse.mock.calls.some(([, options]) => options?.profile === 'inline')).toBe(false);
});

it.each([
    ['普通 ', 3, '普通 **'],
    ['`x y`', 3, '`x *y`'],
    ['$x y$', 3, '$x *y$'],
    ['\\(x y\\)', 4, '\\(x *y\\)'],
    ['$`x y`$', 4, '$`x *y`$'],
] as const)('respects the active math or code markers in %s when pairing', (source, offset, expected) => {
    const muya = bootMuya(source);
    muya.setOptions({ texMathSingleBackslash: true, texMathGfm: true });
    const block = muya.editor.scrollPage!.firstContentInDescendant()! as Format;
    inputAt(block, offset, '*');
    expect(block.text).toBe(expected);
    expect(block.getCursor()?.anchor.offset).toBe(offset + 1);
});

it('updates a reference link when the new label resolves and both parses otherwise see only text', () => {
    const muya = bootMuya('See [ac]\n\n[abc]: https://example.org\n');
    const block = muya.editor.scrollPage!.firstContentInDescendant()! as Format;
    const update = vi.spyOn(block, 'update');
    inputAt(block, 6, 'b');
    expect(block.text).toBe('See [abc]');
    expect(update).toHaveBeenCalled();
    expect(block.domNode!.querySelector('.mu-reference-link')).not.toBeNull();
});

it('still opens the emoji picker while editing a shortcode', () => {
    const muya = bootMuya('Some :smle:');
    const block = muya.editor.scrollPage!.firstContentInDescendant()! as Format;
    const picker = vi.fn();
    muya.eventCenter.on('muya-emoji-picker', picker);
    inputAt(block, 8, 'i');
    expect(block.text).toBe('Some :smile:');
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ emojiText: 'smile' }));
});
