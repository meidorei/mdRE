import { describe, expect, it } from 'vitest'
import { benchmarkDirectory, checkDirectoryUnits } from '../../parity/benchPaths'

describe('desktop benchmark paths', () => {
  it('keeps both roles and all round numbers the same length in UTF-16 units', () => {
    for (const rounds of [1, 10, 11, 100, 101]) {
      const locations = new Set<string>()
      for (let round = 0; round < rounds; round++) {
        for (const candidate of [false, true]) {
          locations.add(benchmarkDirectory('样本📝', candidate, round, rounds))
        }
      }
      expect(locations.size).toBe(2 * rounds)
      const lengths = Array.from(locations, folder => folder.length)
      expect(checkDirectoryUnits(lengths)).toBe(lengths[0])
    }
  })

  it('accepts complete older measurements without inventing a directory length', () => {
    expect(checkDirectoryUnits([undefined, undefined])).toBeUndefined()
    expect(checkDirectoryUnits([90, 90, 90, 90])).toBe(90)
  })

  it('rejects unequal and partially recorded lengths in either order', () => {
    expect(() => checkDirectoryUnits([93, 90])).toThrow(/differ/)
    expect(() => checkDirectoryUnits([90, undefined])).toThrow(/incomplete/)
    expect(() => checkDirectoryUnits([undefined, 90])).toThrow(/incomplete/)
    for (const length of [0, -1, 10.5, Infinity]) {
      expect(() => checkDirectoryUnits([length, length])).toThrow(/Invalid/)
    }
  })
})
