import { describe, expect, it } from 'vitest'
import { pendingImageWrites, trackImageWrite } from '@/services/imageWrites'

const pendingCopy = () => {
  let resolve!: (value: string) => void
  const promise = new Promise<string>(done => { resolve = done })
  return { promise, resolve }
}

describe('local image writes during a document handoff', () => {
  it('allows a normal switch to stay synchronous and isolates documents', async() => {
    expect(pendingImageWrites(undefined)).toBeUndefined()
    const { promise, resolve } = pendingCopy()
    trackImageWrite('a', promise)
    expect(pendingImageWrites('b')).toBeUndefined()
    const wait = pendingImageWrites('a')
    expect(wait).toBeInstanceOf(Promise)
    resolve('assets/a.png')
    await wait
    expect(pendingImageWrites('a')).toBeUndefined()
  })

  it('drains copies started during a wait after the originating block is updated', async() => {
    const events: string[] = []
    const first = pendingCopy()
    const second = pendingCopy()
    const insert = async(action: Promise<string>) => {
      events.push(await trackImageWrite('doc', action))
    }
    const a = insert(first.promise)
    const barrier = pendingImageWrites('doc')?.then(() => events.push('handoff'))
    const b = insert(second.promise)
    first.resolve('first')
    await a
    await Promise.resolve()
    expect(events).toEqual(['first'])
    second.resolve('second')
    await Promise.all([b, barrier])
    expect(events).toEqual(['first', 'second', 'handoff'])
    expect(pendingImageWrites('doc')).toBeUndefined()
  })

  it('leaves a failed write visible to the caller and releases the waiter', async() => {
    const copy = trackImageWrite('bad', Promise.reject(new Error('disk full')))
    const barrier = pendingImageWrites('bad')
    await expect(copy).rejects.toThrow('disk full')
    await barrier
    expect(pendingImageWrites('bad')).toBeUndefined()
  })
})
