let documentView: ((readOnly: boolean) => void) | null = null
let sourceView: (() => Promise<void>) | null = null

export const registerDocumentView = (view: typeof documentView): void => {
  documentView = view
}

export const registerSourceView = (view: (() => Promise<void>) | null): void => {
  sourceView = view
}

export const prepareReading = async(): Promise<void> => {
  if (sourceView) await sourceView()
  documentView?.(true)
}

export const applyReadOnly = (value: boolean): void => {
  documentView?.(value)
}

interface SourceHistoryView {
  getValue: () => string
  setHistory: (history: unknown) => void
  setValue: (value: string) => void
  clearHistory: () => void
}

interface SourceHistorySnapshot {
  markdown: string
  canonicalMarkdown: string
  history: unknown
}

const sourceHistory = new Map<string, SourceHistorySnapshot>()

export const captureSourceHistory = (id: string, snapshot: SourceHistorySnapshot): void => {
  sourceHistory.set(id, snapshot)
}

export const restoreSourceHistory = (id: string, view: SourceHistoryView): void => {
  const cached = sourceHistory.get(id)
  // CodeMirror retains undo history across setValue, even when the next tab has identical text.
  view.clearHistory()
  if (!cached) return
  const markdown = view.getValue()
  if (cached.markdown === markdown || cached.canonicalMarkdown === markdown) {
    if (cached.markdown !== markdown) view.setValue(cached.markdown)
    view.setHistory(cached.history)
  }
}

export const pruneSourceHistory = (ids: Set<string>): void => {
  for (const id of sourceHistory.keys()) if (!ids.has(id)) sourceHistory.delete(id)
}
