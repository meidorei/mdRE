import { describe, expect, it, vi } from 'vitest'
import { createDesktopBridge } from '@shared/host/bridge'
import { createTransport, desktopEvents, resolveDisplayImage } from '@/host/transport'
import { MenuState } from '@/host/menuState'
import type { BootInfo } from '@shared/types/ipc'

const boot: BootInfo = {
  platform: 'win32',
  arch: 'x64',
  versions: {},
  env: {},
  paths: { resources: 'D:\\app', userData: 'D:\\data', ripgrepBinary: 'rg.exe', cwd: 'D:\\docs' },
  MARKDOWN_INCLUSIONS: ['*.md']
}

const setup = () => {
  const events = desktopEvents()
  const invoke = vi.fn(async(_command: string, _payload: Record<string, unknown>): Promise<unknown> => null)
  const sameFile = vi.fn(() => true)
  const ipc = createTransport(boot, events, invoke, sameFile)
  const bridge = createDesktopBridge(boot, boot.platform, ipc, {
    setZoomFactor: vi.fn(), setZoomLevel: vi.fn()
  }, { getPathForFile: vi.fn() })
  return { events, invoke, sameFile, ipc, bridge }
}

describe('Windows desktop transport', () => {
  it('does not issue a native or an app request for unanchored image paths', () => {
    for (const relative of ['media/rId9.png', './images/note.png', '../图片.png']) {
      expect(resolveDisplayImage(relative)).toBe('')
    }
    for (const path of ['file:///C:/笔记/media/rId9.png', 'file://server/share/photo.jpg']) {
      const preview = new URL(resolveDisplayImage(path))
      expect(preview.origin).toBe('http://mdre.localhost')
      expect(preview.searchParams.get('src')).toBe(path)
    }
    for (const url of ['https://example.org/image.png', 'blob:local', 'data:image/png;base64,AA==']) {
      expect(resolveDisplayImage(url)).toBe(url)
    }
  })

  it('returns to cursor-specific menu states after leaving source without a blanket enable', () => {
    const menu = new MenuState(vi.fn())
    menu.handle('mt::view-layout-changed', [7, { sourceCode: true }])
    menu.handle('mt::set-editor-format-menus-enabled', [7, false])
    menu.handle('mt::view-layout-changed', [7, { showSideBar: true }])
    expect(menu.layout.sourceCode).toBe(true)
    menu.handle('mt::view-layout-changed', [7, { sourceCode: false }])
    const selection = { affiliation: { h1: true }, isDisabled: false }
    menu.handle('mt::editor-selection-changed', [7, selection])
    expect(menu.layout).toEqual({ sourceCode: false, showSideBar: true })
    expect(menu.selection).toEqual(selection)
    menu.handle('mt::set-editor-format-menus-enabled', [7, false])
    expect(menu.layout.sourceCode).toBe(true)
    menu.handle('mt::set-editor-format-menus-enabled', [7, true])
    expect(menu.layout.sourceCode).toBe(false)
  })

  it('keeps platform and synchronous path identity semantics before the Vue app starts', () => {
    const { bridge, ipc, sameFile } = setup()
    expect(ipc.sendSync('mt::boot-info')).toEqual(boot)
    expect(bridge.path.join('C:\\data', '笔记.md')).toBe('C:\\data\\笔记.md')
    expect(bridge.process.cwd()).toBe('D:\\docs')
    expect(bridge.rgPath).toBe('rg.exe')
    expect(bridge.fileUtils.hasMarkdownExtension('note.MD')).toBe(true)
    expect(bridge.fileUtils.isSamePathSync('D:\\A.md', 'D:/A.md')).toBe(true)
    expect(bridge.fileUtils.isSamePathSync('D:\\A.md', 'D:/b.md')).toBe(false)
    expect(sameFile).not.toHaveBeenCalled()
    expect(bridge.fileUtils.isSamePathSync('D:\\A.md', 'D:/a.md')).toBe(true)
    expect(sameFile).toHaveBeenCalledTimes(1)
  })

  it('subscribes per window and preserves duplicate handlers and one-shot removal', () => {
    const { events, ipc } = setup()
    const handler = vi.fn()
    const off = ipc.on('mt::toggle-read-only', handler)
    ipc.on('mt::toggle-read-only', handler)
    ipc.once('mt::toggle-read-only', handler)
    const event = { channel: 'mt::toggle-read-only', args: [] }
    events.dispatch(event)
    expect(handler).toHaveBeenCalledTimes(3)
    off()
    off()
    events.dispatch(event)
    expect(handler).toHaveBeenCalledTimes(4)
    ipc.removeAllListeners(event.channel)
    events.dispatch(event)
    expect(handler).toHaveBeenCalledTimes(4)
  })

  it('round trips Maps for the shortcut preference editor', async() => {
    const { ipc, invoke } = setup()
    invoke.mockResolvedValueOnce({ defaultKeybindings: { save: 'Ctrl+S' }, userKeybindings: { save: '' } })
    const bindings = await ipc.invoke('mt::keybinding-get-pref-keybindings')
    expect(bindings.defaultKeybindings.get('save')).toBe('Ctrl+S')
    expect(bindings.userKeybindings.get('save')).toBe('')
    await ipc.invoke('mt::keybinding-save-user-keybindings', bindings.userKeybindings)
    expect(invoke).toHaveBeenLastCalledWith('desktop_invoke', {
      channel: 'mt::keybinding-save-user-keybindings', args: [{ save: '' }]
    })
  })

  it('forwards Unicode metadata and bounded image views without converting bytes to JSON', async() => {
    const image = vi.fn(async(_packet: Uint8Array) => 'result')
    const ipc = createTransport(boot, desktopEvents(), vi.fn(), vi.fn(), { image, read: vi.fn(), write: vi.fn() })
    const data = Uint8Array.from([30, 0, 128, 255, 99]).subarray(1, 4)
    await ipc.invoke('mt::uploader::upload', { isPath: false, image: { name: '图.png', data } })
    const packet = image.mock.calls[0][0]
    const length = new DataView(packet.buffer).getUint32(0, true)
    expect(JSON.parse(new TextDecoder().decode(packet.subarray(4, length + 4)))).toEqual({
      action: 'upload', name: '图.png'
    })
    expect(packet.subarray(length + 4)).toEqual(data)
  })

  it('preserves typed binary reads and writes and forwards error results intact', async() => {
    const { bridge, invoke } = setup()
    const data = Uint8Array.of(0, 128, 255)
    invoke.mockResolvedValueOnce([0, 128, 255])
    expect(await bridge.fileUtils.readFile('sample')).toEqual(data)
    await bridge.fileUtils.writeFile('sample', data)
    expect(invoke).toHaveBeenLastCalledWith('desktop_invoke', {
      channel: 'mt::fs::write-file', args: ['sample', [0, 128, 255]]
    })
    invoke.mockResolvedValueOnce({ ok: true, mime: 'image/png', data: [0, 128, 255] })
    expect(await bridge.electron.clipboard.readImageSource('sample')).toEqual({
      ok: true, mime: 'image/png', data
    })
    invoke.mockResolvedValueOnce({ ok: false, error: 'Invalid server' })
    expect(await bridge.diagram.fetchPlantuml('', '', 'png')).toEqual({ ok: false, error: 'Invalid server' })
  })
})
