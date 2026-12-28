import { watch, type WatchStopHandle } from 'vue'
import type { IFileState } from '@shared/types/files'
import { getSessionActions } from './editor'
import { getOptionsFromState } from './help'

/** Observe membership separately so typing does not read every other tab's save options. */
export const watchCheckpointTabs = (
  tabs: () => readonly IFileState[],
  schedule: () => void
): WatchStopHandle => {
  // Reordering retains the observers. Reloading a tab may replace its object
  // while keeping its document ID, so key these by the object itself.
  const stops = new Map<IFileState, WatchStopHandle>()
  const stopTabs = watch(
    () => new Set(tabs()),
    (files, previous) => {
      for (const [file, stop] of stops) {
        if (files.has(file)) continue
        stop()
        stops.delete(file)
      }
      for (const file of files) {
        if (stops.has(file)) continue
        const stop = watch(
          () => [file.id, file.markdown, getOptionsFromState(file), file.readOnly],
          () => schedule()
        )
        stops.set(file, stop)
      }
      if (previous) schedule()
    },
    { immediate: true }
  )
  return () => {
    stopTabs()
    for (const stop of stops.values()) stop()
    stops.clear()
  }
}

export const requestWindowCheckpoint = (transactionId?: string): Promise<unknown> => {
  const session = getSessionActions()
  if (!session) return Promise.resolve(false)
  return session.checkpoint(transactionId)
}

export const scheduleWindowCheckpoint = (): void => {
  const session = getSessionActions()
  if (session) session.scheduleCheckpoint()
}
