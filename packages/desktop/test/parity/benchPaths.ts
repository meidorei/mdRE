import { strict as assert } from 'node:assert'
import { join } from 'node:path'

// The workload streams thousands of absolute paths before opening the
// long document. Keep both roles and every round the same length so that
// changing an executable's role cannot change the size of those messages.
export const benchmarkDirectory = (root: string, candidate: boolean, round: number, rounds: number) => {
  const role = candidate ? 'candidate' : 'reference'
  const suffix = String(round).padStart(String(rounds - 1).length, '0')
  return join(root, role + '-' + suffix)
}

// Historical runs never recorded path lengths. Do not infer a length
// from the archive location, which may differ from the original directory.
export const checkDirectoryUnits = (lengths: readonly (number | undefined)[]) => {
  const units = lengths[0]
  assert(units === undefined || (Number.isSafeInteger(units) && units > 0), 'Invalid fixture directory length')
  assert(lengths.every(n => n === units), 'Fixture directory lengths differ or are incomplete')
  return units
}
