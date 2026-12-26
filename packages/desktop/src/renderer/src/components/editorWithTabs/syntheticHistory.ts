import { hashContent } from '@muyajs/core/utils/text'

export { hashContent }

// Save tracking uses content IDs because engine undo depth is reused for divergent edits.
// Each distinct document gets a fresh ID; revisiting saved content restores its saved ID.
// The store consumes a single-entry history containing that ID, separately from engine undo.

export interface IFileHistoryLike {
  stack: Array<{ id: number | string; [key: string]: unknown }>
  index: number
  lastEditIndex: number
  lastInitIndex: number
}

// Per-tab content IDs; reset baseline to ID 0 after setContent clears engine history.
export class SyntheticHistory {
  private counter = 0
  private readonly idByContent = new Map<bigint, number>()

  constructor(baselineContent: string = '') {
    this.idByContent.set(hashContent(baselineContent), 0)
  }

  // Revisiting content reuses its original ID, including after undo or redo.
  idFor(content: string): number {
    return this.idForKey(hashContent(content))
  }

  private idForKey(key: bigint): number {
    let id = this.idByContent.get(key)
    if (id === undefined) {
      id = ++this.counter
      this.idByContent.set(key, id)
    }
    return id
  }

  // Only stack[lastEditIndex].id is read for save tracking; other fields preserve its contract.
  build(content: string): IFileHistoryLike {
    return this.buildFromKey(hashContent(content))
  }

  buildFromKey(key: bigint): IFileHistoryLike {
    return {
      stack: [{ id: this.idForKey(key) }],
      index: 0,
      lastEditIndex: 0,
      lastInitIndex: -1
    }
  }
}
