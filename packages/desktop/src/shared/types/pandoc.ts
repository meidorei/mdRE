/** Document conversion capability shared by the Electron and Windows hosts. */
export interface PandocCommandInfo {
  /** Absolute path of the binary that would run, or `null` when none could be named. */
  command: string | null
  /** The Windows host converts in-process and needs no command probe. */
  native?: boolean
}
