import { describe, expect, it } from 'vitest'
import { checkScroll, scrollFrames, scrollSummary, type ScrollTrial } from '../../parity/scrollResults'

const sample = (edition: ScrollTrial['edition'], height: number, naturalHeight?: number): ScrollTrial => ({
  edition, round: 0, size: [1200, 802, 972, height, 1.5], naturalHeight,
  origin: 0, steps: 600, max: 92000, moved: scrollFrames, stop: 0, tables: 55,
  frames: Array.from({ length: scrollFrames }, () => 6.1)
})

describe('paired scroll surfaces', () => {
  it('preserves native measurements and rejects differently sized editors', () => {
    const old = sample('electron', 742)
    const current = sample('tauri', 742)
    checkScroll(current, old)
    expect(scrollSummary([old, current], 'electron', 1, 165)).not.toHaveProperty('editorHeights')
    expect(() => checkScroll(sample('tauri', 705), old)).toThrow()
  })

  it('retains both natural heights and all 1200 intervals at the common height', () => {
    const old = sample('electron', 705, 742)
    const current = sample('tauri', 705, 705)
    checkScroll(old)
    checkScroll(current, old)
    const result = scrollSummary([old, current], 'electron', 1, 165)
    expect(result.editorHeights).toEqual({ electron: 742, tauri: 705, measured: 705 })
    expect(result.tauri.n).toBe(scrollFrames)
    expect(() => checkScroll({ ...current, frames: current.frames.slice(1) }, old)).toThrow()
    expect(() => checkScroll({ ...current, moved: scrollFrames - 1 }, old)).toThrow()
  })

  it('rejects mixed modes, clipped views smaller than both editors and changed native heights', () => {
    const old = sample('baseline', 705, 742)
    const current = sample('tauri', 705, 705)
    expect(() => checkScroll(sample('tauri', 705), old)).toThrow(/Mixed/)
    expect(() => checkScroll(sample('tauri', 705, 704), old)).toThrow(/Invalid natural/)
    expect(() => checkScroll(sample('tauri', 704, 705), old)).toThrow()
    expect(() => scrollSummary([old, sample('tauri', 705, 706)], 'baseline', 1, 165)).toThrow(/smaller/)
    expect(() => scrollSummary([
      old, current, { ...current, round: 1 }, { ...old, round: 1, naturalHeight: 741 }
    ], 'baseline', 2, 165)).toThrow(/changed/)
  })
})
