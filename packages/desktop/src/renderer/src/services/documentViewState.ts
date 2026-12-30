import type CodeMirror from 'codemirror'
import type { MyRE, TSelectionState } from '@myre/core'
import type { DocumentViewState, SourcePosition, SourceScrollAnchor, IFileState } from '@shared/types/files'
import { STATE_LIMITS } from '@shared/types/applicationState'
import { getHash } from '@/util/fileSystem'
import { adjustTrailingNewlines } from '@/util/markdown'

interface SourceView {
  editor: Pick<CodeMirror.Editor, 'getValue' | 'getCursor' | 'setSelection' | 'lineCount' | 'getLine'>
  // The mounted editor invalidates its snapshot on beforeChange and refreshes it on flush.
  markdown?: () => string
  // The pane owns the scroll position, including in a windowed CodeMirror.
  container: HTMLElement
  scrollAnchor?: () => SourceScrollAnchor | undefined
  syncScroll?: (saved?: SourceScrollAnchor) => void
}
interface RenderedView {
  engine: Pick<MyRE, 'getMarkdown' | 'getSelectionState' | 'setSelection' | 'setCursorByOffset'>
  container: HTMLElement
  refreshToc?(): void
}
/** Only the active editor is exposed; isCurrent guards asynchronous hash completion. */
interface ViewPorts {
  source?: SourceView
  rendered?: RenderedView
  collapsedOutlineKeys?: string[]
  // Must match the policy used to normalize the tab Markdown.
  trimTrailingNewline?: number
  isCurrent?: () => boolean
  // Mode handoffs already synchronize the caret; only their stored scroll is restored.
  preserveCaret?: boolean
}
const nonnegative = (value: number): number => (Number.isFinite(value) ? Math.max(0, value) : 0)
const position = (source: SourceView['editor'], value: SourcePosition): SourcePosition => {
  const line = Math.min(Math.floor(nonnegative(value.line)), source.lineCount() - 1)
  return { line, ch: Math.min(Math.floor(nonnegative(value.ch)), source.getLine(line).length) }
}
const keys = (values: string[]): string[] =>
  [...new Set(values.filter((value) => typeof value === 'string'))].slice(
    0,
    STATE_LIMITS.collapsedOutlineKeysPerDocument
  )
const sourceMarkdown = (view: SourceView): string => view.markdown?.() ?? view.editor.getValue()
const matchesMarkdown = (current: string, markdown: string, policy = 2, origin: 'source' | 'rendered' = 'rendered'): boolean =>
  current === markdown ||
  adjustTrailingNewlines(current, policy, origin) === adjustTrailingNewlines(markdown, policy, origin)

/** Applies editor view state without reading or writing document files or editor contents. */
export class DocumentViewAdapter {
  // Scroll, caret and save checkpoints can all observe the same text. Keep only
  // the latest exact input per mounted view, including a hash still in flight.
  private readonly _digests = new WeakMap<SourceView | RenderedView, {
    markdown: string
    hash: Promise<string>
  }>()

  constructor(
    private readonly _hash: (markdown: string) => Promise<string> =
      (markdown) => getHash(markdown, 'utf8', 'sha256')
  ) {}

  private _contentHash(markdown: string, ports: ViewPorts): Promise<string> {
    const view = ports.source ?? ports.rendered
    if (!view) return this._hash(markdown)
    const cached = this._digests.get(view)
    if (cached?.markdown === markdown) return cached.hash
    const hash = this._hash(markdown)
    this._digests.set(view, { markdown, hash })
    void hash.catch(() => {
      if (this._digests.get(view)?.hash === hash) this._digests.delete(view)
    })
    return hash
  }

  async capture(markdown: string, ports: ViewPorts): Promise<DocumentViewState> {
    const source = ports.source
    const selection = !source ? (ports.rendered?.engine.getSelectionState() ?? null) : null
    const matching = source && matchesMarkdown(sourceMarkdown(source), markdown, ports.trimTrailingNewline, 'source')
    const scrollAnchor = matching ? source.scrollAnchor?.() : undefined
    const captured = {
      sourceSelection:
        matching
          ? {
            anchor: position(source.editor, source.editor.getCursor('anchor')),
            focus: position(source.editor, source.editor.getCursor('head'))
          }
          : null,
      renderedSelection: selection
        ? (JSON.parse(JSON.stringify(selection)) as DocumentViewState['renderedSelection'])
        : null,
      sourceScrollTopPx: nonnegative(ports.source?.container.scrollTop ?? 0),
      ...(scrollAnchor && { sourceScrollAnchor: scrollAnchor }),
      renderedScrollTopPx: nonnegative(ports.rendered?.container.scrollTop ?? 0),
      collapsedOutlineKeys: keys(ports.collapsedOutlineKeys ?? [])
    }
    return { ...captured, contentSha256: await this._contentHash(markdown, ports) }
  }

  async restore(
    markdown: string,
    state: DocumentViewState | null,
    ports: ViewPorts,
    enabled = true
  ): Promise<string[]> {
    const matching =
      enabled && state !== null && state.contentSha256 === (await this._contentHash(markdown, ports))
    if (ports.isCurrent && !ports.isCurrent()) return []
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const source = ports.source
    if (source) {
      const selection = enabled ? state?.sourceSelection : null
      const anchor = position(source.editor, selection?.anchor ?? { line: 0, ch: 0 })
      const focus = position(source.editor, selection?.focus ?? { line: 0, ch: 0 })
      if (!ports.preserveCaret) source.editor.setSelection(anchor, focus, { scroll: false })
      source.container.scrollTop = enabled ? nonnegative(state?.sourceScrollTopPx ?? 0) : 0
      // A pending native scroll from setting the incoming caret must not
      // overwrite the saved viewport before the outer scroll event fires.
      source.syncScroll?.(matching ? state?.sourceScrollAnchor : undefined)
    }
    if (ports.rendered) {
      const { engine, container } = ports.rendered
      let restored = false
      if (!ports.preserveCaret && matching && state?.renderedSelection) {
        try {
          const selection = JSON.parse(JSON.stringify(state.renderedSelection)) as TSelectionState
          restored = engine.setSelection(selection)
        } catch {
          restored = false
        }
      }
      if (!ports.preserveCaret && !restored)
        engine.setCursorByOffset({ anchor: { line: 0, ch: 0 }, focus: { line: 0, ch: 0 } })
      ports.rendered.refreshToc?.()
      container.scrollTop = enabled ? nonnegative(state?.renderedScrollTopPx ?? 0) : 0
    }
    if (
      focused &&
      focused !== document.body &&
      focused.isConnected &&
      !ports.rendered?.container.contains(focused)
    )
      focused.focus({ preventScroll: true })
    return matching && state ? keys(state.collapsedOutlineKeys) : []
  }
}

/** Teardown releases only its own editor binding, preserving a newer mounted view. */
interface Binding<T> {
  documentId: () => string | null
  view: T
}
let source: Binding<SourceView> | null = null
let rendered: (Binding<RenderedView> & { markdown: () => string }) | null = null
let changed: (() => void) | null = null
const adapter = new DocumentViewAdapter()

export const registerSourceViewState = (binding: Binding<SourceView>): (() => void) => {
  source = binding
  return () => {
    if (source === binding) source = null
  }
}
export const registerRenderedViewState = (
  binding: Binding<RenderedView> & { markdown: () => string }
): (() => void) => {
  rendered = binding
  return () => {
    if (rendered === binding) rendered = null
  }
}
export const onDocumentViewChange = (listener: (() => void) | null): void => {
  changed = listener
}
export const documentViewChanged = (): void => {
  changed?.()
}
const portsFor = (id: string): ViewPorts => ({
  source: source?.documentId() === id ? source.view : undefined,
  rendered: rendered?.documentId() === id ? rendered.view : undefined
})
export const captureDocumentView = async(
  file: Pick<IFileState, 'id' | 'markdown' | 'trimTrailingNewline' | 'tocCollapsedKeys' | 'viewState'>
): Promise<DocumentViewState> => {
  const { id, markdown, trimTrailingNewline, tocCollapsedKeys = [], viewState: previous } = file
  const ports = portsFor(id)
  const captured = await adapter.capture(markdown, {
    ...ports,
    collapsedOutlineKeys: tocCollapsedKeys,
    trimTrailingNewline
  })
  if (previous?.contentSha256 === captured.contentSha256) {
    if (!ports.source) {
      captured.sourceSelection = previous.sourceSelection
        ? JSON.parse(JSON.stringify(previous.sourceSelection))
        : null
      captured.sourceScrollTopPx = previous.sourceScrollTopPx
      if (previous.sourceScrollAnchor) captured.sourceScrollAnchor = { ...previous.sourceScrollAnchor }
    } else {
      captured.renderedSelection = previous.renderedSelection
        ? JSON.parse(JSON.stringify(previous.renderedSelection))
        : null
      captured.renderedScrollTopPx = previous.renderedScrollTopPx
    }
  }
  return captured
}
export const isDocumentViewReady = (id: string, markdown: string, trimTrailingNewline = 2): boolean => {
  const ports = portsFor(id)
  const current = ports.source
    ? sourceMarkdown(ports.source)
    : rendered?.documentId() === id ? rendered.markdown() : null
  return current !== null && matchesMarkdown(current, markdown, trimTrailingNewline, ports.source ? 'source' : 'rendered')
}
export const restoreDocumentView = (
  id: string,
  markdown: string,
  state: DocumentViewState | null,
  isCurrent: () => boolean,
  preserveCaret = false
): Promise<string[]> => {
  const ports = portsFor(id)
  return adapter.restore(
    markdown,
    state,
    {
      ...ports,
      rendered: ports.source ? undefined : ports.rendered,
      isCurrent,
      preserveCaret
    }
  )
}
