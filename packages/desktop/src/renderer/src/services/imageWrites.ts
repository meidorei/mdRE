// MyRE temporarily inserts ![loading-id](...) while resolving a local asset.
// Its continuation patches the originating block after the promise resolves.
// A synchronous editor flush alone cannot commit this asynchronous change.
const inFlight = new Map<string, Set<Promise<string>>>()

export const trackImageWrite = (id: string, write: Promise<string>): Promise<string> => {
  const batch = inFlight.get(id) ?? new Set<Promise<string>>()
  inFlight.set(id, batch)
  batch.add(write)
  const settled = () => {
    // Give the engine's await continuation a chance to patch the block first.
    queueMicrotask(() => {
      batch.delete(write)
      if (!batch.size) inFlight.delete(id)
    })
  }
  void write.then(settled, settled)
  return write
}

// Keep ordinary switches synchronous. A second insertion while waiting for
// a previous copy belongs to the same document and must be drained as well.
export const pendingImageWrites = (id: string | undefined): Promise<void> | undefined => {
  const batch = id && inFlight.get(id)
  if (!batch) return
  return Promise.allSettled(batch).then(() => pendingImageWrites(id))
}
