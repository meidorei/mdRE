import type {
  BootInfo, IpcInvokeChannels, IpcMainEventChannels, IpcSyncChannels
} from '@shared/types/ipc'
import type { WindowInitialization } from '@shared/types/applicationState'

export interface NativeMessage {
  channel: string
  args: unknown[]
}

type Receive = (args: unknown[]) => void
type Invoke = (command: string, payload: Record<string, unknown>) => Promise<unknown>
interface BinaryIO {
  image(packet: Uint8Array): Promise<unknown>
  read(path: string): Promise<ArrayBuffer>
  write(path: string, data: Uint8Array, createParents: boolean): Promise<void>
  checkpoint?(packet: Uint8Array): Promise<unknown>
}

// WebView2 copies large request bodies several times. Compress a snapshot of
// the same JSON and use the same native validation, sequence and receipt.
// Keep this bound in sync with MAX_CHECKPOINT_BYTES in checkpoint.rs.
const maxCheckpointBytes = 8 * 1024 * 1024
type Checkpoint = IpcInvokeChannels['mt::state::checkpoint']['args'][0]

const checkpoint = async(
  request: Checkpoint,
  send: (packet: Uint8Array) => Promise<unknown>,
  native: Invoke
): Promise<unknown> => {
  const plain = (value: Checkpoint) => native('desktop_invoke', {
    channel: 'mt::state::checkpoint', args: [value]
  })
  const length = request.dirtyContents.reduce((size, update) => size + update.markdown.length, 0)
  if (length < 64 * 1024 || length > maxCheckpointBytes || typeof CompressionStream === 'undefined')
    return plain(request)

  const json = JSON.stringify(request)
  const bytes = new TextEncoder().encode(json)
  if (bytes.length > maxCheckpointBytes) return plain(request)
  let packet: Uint8Array
  try {
    const stream = new Response(bytes).body?.pipeThrough(new CompressionStream('gzip'))
    if (!stream) return plain(request)
    packet = new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    // No IPC has been sent yet. Use the captured data even if the user kept typing.
    return plain(JSON.parse(json))
  }
  // A failed native request must never cause a second write.
  return packet.length < bytes.length ? send(packet) : plain(JSON.parse(json))
}

const imagePacket = (metadata: Record<string, unknown>, data: Uint8Array): Uint8Array => {
  const fields = new TextEncoder().encode(JSON.stringify(metadata))
  const packet = new Uint8Array(4 + fields.byteLength + data.byteLength)
  new DataView(packet.buffer).setUint32(0, fields.byteLength, true)
  packet.set(fields, 4)
  packet.set(data, fields.byteLength + 4)
  return packet
}

// Never resolve an untitled document's relative links against the application
// origin. Once the document has a path, MyRE provides its complete file URL.
export const resolveDisplayImage = (src: string): string => {
  if (/^file:\/\//i.test(src)) return 'http://mdre.localhost/image?' + new URLSearchParams({ src })
  return /^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith('//') ? src : ''
}

export const desktopEvents = () => {
  const subscriptions = new Map<string, Set<Receive>>()
  // Loading the editor can delay native replies until after the first layout.
  // Read once before importing Vue. Any intervening message, even one with no
  // subscribers yet, makes the early snapshot unsafe to reuse.
  let firstWindow: { snapshot?: WindowInitialization } | undefined
  const prepareWindow = async(ipc: Pick<ElectronIpcRenderer, 'invoke'>): Promise<void> => {
    const entry: { snapshot?: WindowInitialization } = {}
    firstWindow = entry
    entry.snapshot = await ipc.invoke('mt::state::get-window-initialization')
  }
  const takeWindow = (): WindowInitialization | undefined => {
    const snapshot = firstWindow?.snapshot
    if (snapshot) firstWindow = undefined
    return snapshot
  }
  const subscribe = <K extends keyof IpcMainEventChannels>(
    channel: K,
    listener: (event: unknown, ...args: IpcMainEventChannels[K]) => void,
    once: boolean
  ): (() => void) => {
    const listeners = subscriptions.get(channel) ?? new Set<Receive>()
    const callback = (args: unknown[]): void => {
      if (once) remove()
      listener(undefined, ...(args as IpcMainEventChannels[K]))
    }
    const remove = (): void => {
      listeners.delete(callback)
      if (!listeners.size && subscriptions.get(channel) === listeners) subscriptions.delete(channel)
    }
    listeners.add(callback)
    subscriptions.set(channel, listeners)
    return remove
  }
  const dispatch = ({ channel, args }: NativeMessage): void => {
    firstWindow = undefined
    const handlers = subscriptions.get(channel)
    if (!handlers) return
    for (const handler of [...handlers]) handler(args)
  }
  return {
    prepareWindow,
    takeWindow,
    subscribe,
    dispatch,
    clear: (channel: string): void => { subscriptions.delete(channel) }
  }
}

const decode = (channel: keyof IpcInvokeChannels, data: unknown): unknown => {
  if (channel === 'mt::keybinding-get-pref-keybindings') {
    const { defaultKeybindings, userKeybindings } = data as Record<string, Record<string, string>>
    return {
      defaultKeybindings: new Map(Object.entries(defaultKeybindings)),
      userKeybindings: new Map(Object.entries(userKeybindings))
    }
  }
  if (channel === 'mt::fs::read-file' && Array.isArray(data)) return Uint8Array.from(data)
  if (channel === 'mt::diagram::fetch-plantuml' || channel === 'mt::clipboard::read-image-source') {
    const result = data as { ok: boolean; mime?: string; base64?: string; data?: number[] }
    if (result.ok && result.base64 !== undefined) {
      const bytes = Uint8Array.from(atob(result.base64), char => char.charCodeAt(0))
      return { ok: true, mime: result.mime, data: bytes }
    }
    if (result.ok && result.data) return { ...result, data: Uint8Array.from(result.data) }
  }
  return data
}

export const createTransport = (
  boot: BootInfo,
  events: ReturnType<typeof desktopEvents>,
  native: Invoke,
  sameFile: (a: string, b: string) => boolean,
  binary?: BinaryIO
): ElectronIpcRenderer => ({
  invoke: async<K extends keyof IpcInvokeChannels>(
    channel: K,
    ...args: IpcInvokeChannels[K]['args']
  ): Promise<IpcInvokeChannels[K]['ret']> => {
    if (channel === 'mt::state::get-window-initialization') {
      const first = events.takeWindow()
      if (first) return first
    }
    if (binary?.checkpoint && channel === 'mt::state::checkpoint') {
      return checkpoint(args[0] as Checkpoint, binary.checkpoint, native)
    }
    if (binary && channel === 'mt::clipboard::write-image' && args[0] instanceof Uint8Array) {
      return binary.image(imagePacket({ action: 'copy', options: args[1] }, args[0]))
    }
    if (binary && channel === 'mt::uploader::upload') {
      const request = args[0] as { isPath: boolean; image: { name: string; data: Uint8Array | number[] } }
      if (!request.isPath) {
        const { name, data } = request.image
        return binary.image(imagePacket({ action: 'upload', name },
          data instanceof Uint8Array ? data : Uint8Array.from(data)))
      }
    }
    if (binary && typeof args[0] === 'string') {
      if (channel === 'mt::fs::read-file' && !args[1]) {
        return new Uint8Array(await binary.read(args[0]))
      }
      if ((channel === 'mt::fs::write-file' || channel === 'mt::fs::output-file') && args[1] instanceof Uint8Array) {
        return binary.write(args[0], args[1], channel === 'mt::fs::output-file')
      }
    }
    const data = await native('desktop_invoke', {
      channel,
      args: args.map(arg => {
        if (arg instanceof Uint8Array) return Array.from(arg)
        if (arg instanceof Map) return Object.fromEntries(arg)
        return arg
      })
    })
    if (channel === 'mt::state::save-document') {
      // Native close still sends this event. For Ctrl+S and Save As the same
      // window already receives the complete saved snapshot in its reply.
      const saved = data as IpcInvokeChannels['mt::state::save-document']['ret']
      if (saved.status === 'saved') {
        try {
          // The string is immutable. Clone the mutable metadata without
          // serializing another full copy of a potentially large document.
          const { savedMarkdown, ...metadata } = saved
          events.dispatch({
            channel: 'mt::state::document-saved',
            args: [{ ...structuredClone(metadata), savedMarkdown }]
          })
        } catch (error) {
          // A listener error cannot undo a successful write.
          console.error('Saved document listener failed', error)
        }
      }
    }
    return decode(channel, data) as IpcInvokeChannels[K]['ret']
  },
  send: (channel, ...args) => {
    void native('desktop_send', { channel, args }).catch(error => {
      console.error('Desktop message failed', channel, error)
    })
  },
  sendSync: <K extends keyof IpcSyncChannels>(
    channel: K,
    ...args: IpcSyncChannels[K]['args']
  ): IpcSyncChannels[K]['ret'] => {
    if (channel === 'mt::boot-info') return boot
    const [a, b] = args as [string, string]
    return sameFile(a, b)
  },
  on: (channel, listener) => events.subscribe(channel, listener, false),
  once: (channel, listener) => events.subscribe(channel, listener, true),
  removeAllListeners: events.clear
})
