import { describe, expect, it } from 'vitest'
import { alignVSync } from '../../parity/webviewTrace'

describe('WebView2 sync intervals on the page clock', () => {
  const start = { name: 'mdre-input-start', thread: '1.2', at: 10010 }
  const end = { name: 'mdre-input-end', thread: '1.2', at: 10210.5 }
  const query = {
    name: 'WinVSyncProvider::GetVSyncIntervalIfAvailable',
    thread: '2.4', threadName: 'GpuVSyncThread', at: 10060.25, duration: 125
  }

  it('keeps GPU wait time separate from thread CPU time and rejects unrelated events', () => {
    const events = [
      start, { ...query, cpuMs: 0.12 }, { ...query, name: 'RunTask' },
      { ...query, threadName: 'CrRendererMain' }, { ...query, at: 10020.25, duration: 1 }, end
    ]
    expect(alignVSync(events, 10, 210)).toEqual({
      driftMs: 0.5,
      queries: [{ start: 20, end: 21 }, { start: 60, end: 185, cpuMs: 0.12 }]
    })
  })

  it('does not interpret missing events or invalid durations as a zero wait', () => {
    expect(() => alignVSync([start, end], 10, 210)).toThrow(/No Windows VSync/)
    expect(() => alignVSync([start, { ...query, duration: NaN }, end], 10, 210)).toThrow(/Invalid/)
    expect(() => alignVSync([start, { ...query, cpuMs: -1 }, end], 10, 210)).toThrow()
  })
})
