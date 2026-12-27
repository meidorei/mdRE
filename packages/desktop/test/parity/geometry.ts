import type { ElectronApplication } from 'playwright'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { windowsSession } from './specHost'
import type { DisplayArea } from '../../src/main/applicationState/windowGeometry'

type Frame = DisplayArea['workArea']
export type WindowMetrics = { primary: string; displays: DisplayArea[]; bounds: Frame; maximized: boolean }

export const nativeBounds = async(pid: number, bounds?: Frame): Promise<WindowMetrics & { pixels: Frame }> => {
  const { stdout } = await promisify(execFile)('pwsh.exe', [
    '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/geometry.ps1'), String(pid),
    ...(bounds ? [bounds.x, bounds.y, bounds.width, bounds.height].map(String) : [])
  ], { windowsHide: true, timeout: 20000 })
  return JSON.parse(stdout)
}

export const measureWindowsFrame = async(app: ElectronApplication, bounds?: Frame): Promise<WindowMetrics> => {
  // On Windows Playwright can return the launching cmd.exe as the child.
  const pid = windowsSession(app) ? app.process().pid : await app.evaluate(() => process.pid)
  if (!pid) throw new Error('Missing desktop process')
  return nativeBounds(pid, bounds)
}

export const windowMetrics = async(app: ElectronApplication, bounds?: Frame): Promise<WindowMetrics> => {
  if (windowsSession(app)) return measureWindowsFrame(app, bounds)
  return app.evaluate(({ screen, BrowserWindow }, bounds) => {
    const window = BrowserWindow.getAllWindows()[0]
    if (bounds) window.setBounds(bounds)
    return {
      displays: screen.getAllDisplays().map(display => ({ id: String(display.id), workArea: display.workArea })),
      primary: String(screen.getPrimaryDisplay().id),
      bounds: window.getNormalBounds(),
      maximized: window.isMaximized()
    }
  }, bounds)
}
