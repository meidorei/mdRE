import { describe, expect, it } from 'vitest'
import { alignCompilation, handlerCompilation } from '../../parity/inputCompilation'

describe('WebView2 compilation during input', () => {
  const start = { name: 'mdre-input-start', thread: '1.2', at: 10010 }
  const end = { name: 'mdre-input-end', thread: '1.2', at: 10030 }
  const code = { name: 'V8.CompileCode', thread: '1.2', at: 10016, duration: 2 }

  it('aligns unordered intervals to the page and skips workers and nested parse events', () => {
    const events = [
      end, code, { ...code, at: 10012 }, { ...code, thread: '1.3' },
      { ...code, thread: '2.2' }, { ...code, name: 'V8.ParseFunction' }, start
    ]
    expect(alignCompilation(events, 10, 30)).toEqual({ driftMs: 0, spans: [[12, 14], [16, 18]] })
  })

  it('rejects missing, duplicate, inconsistent or cross-thread page markers', () => {
    expect(() => alignCompilation([start, code], 10, 30)).toThrow()
    expect(() => alignCompilation([start, start, code, end], 10, 30)).toThrow()
    expect(() => alignCompilation([start, code, end], 10, 31)).toThrow(/clock/)
    expect(() => alignCompilation([start, code, { ...end, thread: '2.2' }], 10, 30)).toThrow(/threads/)
  })

  it('distinguishes a handler with no compilation from an unsupported trace', () => {
    expect(() => alignCompilation([start, end], 10, 30)).toThrow(/No V8/)
    expect(() => alignCompilation([start, { ...code, duration: -1 }, end], 10, 30)).toThrow(/Invalid/)
    const { spans } = alignCompilation([start, code, end], 10, 30)
    expect(handlerCompilation(spans, 18, 22)).toEqual({ compileEvents: 0, handlerCompileMs: 0 })
    expect(handlerCompilation(spans, 17, 17)).toEqual({ compileEvents: 0, handlerCompileMs: 0 })
    expect(() => handlerCompilation(spans, 18, 16)).toThrow()
  })

  it('clips intervals at both boundaries and counts overlapping time only once', () => {
    expect(handlerCompilation([
      [1, 4], [3, 7], [4, 5], [6, 8], [9, 9], [10, 14], [12, 15]
    ], 4, 12)).toEqual({ compileEvents: 4, handlerCompileMs: 6 })
  })
})
