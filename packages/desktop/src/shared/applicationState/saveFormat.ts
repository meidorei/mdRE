import type { SaveFormatState } from '../types/files'

/** Checkpoints and disk receipts compare format values independently of IPC field order. */
export const sameSaveFormat = (a: SaveFormatState, b: SaveFormatState): boolean =>
  a.encoding.encoding === b.encoding.encoding &&
  a.encoding.isBom === b.encoding.isBom &&
  a.lineEnding === b.lineEnding &&
  a.adjustLineEndingOnSave === b.adjustLineEndingOnSave &&
  a.trimTrailingNewline === b.trimTrailingNewline
