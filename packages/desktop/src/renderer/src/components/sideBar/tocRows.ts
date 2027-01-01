import { markRaw, shallowReactive } from 'vue'
import type { KeyedTocNode } from '@/util/tocKeys'

// treeKey identifies a live editor block. The content-derived key still
// identifies a fold in a saved view, including after a tab switch.
export interface TocRow extends KeyedTocNode {
  treeKey: string
  children: TocRow[]
}

const sameBlocks = (rows: TocRow[], nodes: KeyedTocNode[]): boolean =>
  rows.length === nodes.length && rows.every((row, i) => {
    const node = nodes[i]
    return typeof row.slug === 'string' && !!row.slug && row.slug === node.slug &&
      sameBlocks(row.children, node.children)
  })

const updateLabels = (rows: TocRow[], nodes: KeyedTocNode[]): void => {
  rows.forEach((row, i) => {
    const node = nodes[i]
    row.label = node.label
    row.labelHtml = node.labelHtml
    row.key = node.key
    updateLabels(row.children, node.children)
  })
}

export const updateTocRows = (rows: TocRow[], nodes: KeyedTocNode[]): TocRow[] => {
  if (sameBlocks(rows, nodes)) {
    updateLabels(rows, nodes)
    return rows
  }

  // el-tree watches data deeply and would rebuild every node on a rename.
  // Replace the whole structure on a structural edit, and let each label
  // slot track just its own reactive fields between those edits.
  const slugs = new Set<string>()
  const create = (items: KeyedTocNode[]): TocRow[] => items.map(node => {
    const { slug } = node
    let treeKey = 'key:' + node.key
    if (typeof slug === 'string' && slug && !slugs.has(slug)) {
      treeKey = 'block:' + slug
      slugs.add(slug)
    }
    return shallowReactive({ ...node, treeKey, children: create(node.children) })
  })
  return markRaw(create(nodes))
}

const visitBranches = (rows: TocRow[], visit: (row: TocRow) => void): void => {
  for (const row of rows) {
    if (!row.children.length) continue
    visit(row)
    visitBranches(row.children, visit)
  }
}

export const tocBranchKeys = (rows: TocRow[], identify = (row: TocRow) => row.treeKey): Map<string, string> => {
  const keys = new Map<string, string>()
  visitBranches(rows, row => keys.set(identify(row), row.key))
  return keys
}

type BranchKeys = ReadonlyMap<string, string>
interface TocChange {
  before: TocRow[]
  after: TocRow[]
  headings?: { slug?: string; previousSlug?: string }[]
}

// Deleting up to the next heading may keep the first block but all of the
// second heading's children. Match only that intact group, since an ancestor
// will also have lost a child. Undo runs the same comparison in reverse.
const matchMergedHeadings = (before: TocRow[], after: TocRow[], previous: BranchKeys, current: BranchKeys) => {
  const missing = new Map<string, TocRow>()
  visitBranches(before, row => {
    if (!current.has(row.treeKey)) missing.set(row.children[0].treeKey, row)
  })
  return tocBranchKeys(after, row => {
    const owner = missing.get(row.children[0].treeKey)
    if (!owner || !previous.has(row.treeKey) || owner.label !== row.label) return row.treeKey
    return sameBlocks(owner.children, row.children) ? owner.treeKey : row.treeKey
  })
}

const matchSections = (previous: BranchKeys, current: BranchKeys, { before, after, headings }: TocChange) => {
  if (!previous.size || !current.size || before === after) return
  if ([...previous.keys()].some(id => current.has(id))) {
    if (previous.size === current.size) return
    return previous.size > current.size
      ? { from: previous, to: matchMergedHeadings(before, after, previous, current) }
      : { from: matchMergedHeadings(after, before, current, previous), to: current }
  }

  // Source undo/redo recreates every block. Use the old identities for
  // this comparison only, never for live tree keys or scroll anchors.
  if (headings?.some(item => item.previousSlug)) {
    const aliases = new Map<string, string>()
    for (const { slug, previousSlug } of headings) {
      if (slug && previousSlug) aliases.set('block:' + slug, 'block:' + previousSlug)
    }
    return { from: previous, to: tocBranchKeys(after, row => aliases.get(row.treeKey) ?? row.treeKey) }
  }

  // Without live blocks, use intact sections only when they uniquely
  // account for every remaining branch.
  if (previous.size === current.size) return
  const identify = (row: TocRow): string => JSON.stringify(row, ['label', 'children'])
  const from = tocBranchKeys(before, identify)
  const to = tocBranchKeys(after, identify)
  if (from.size !== previous.size || to.size !== current.size) return
  const [smaller, larger] = from.size < to.size ? [from, to] : [to, from]
  for (const id of smaller.keys()) {
    if (!larger.has(id)) return
  }
  return { from, to }
}

// Content keys are numbered in document order. Resolve every change against
// the same snapshot so B → C and C → C(2) do not move the first fold twice.
export const remapTocFolds = (
  folded: readonly string[],
  previous: BranchKeys,
  current: BranchKeys,
  rows?: TocChange
): string[] | undefined => {
  const sections = rows && matchSections(previous, current, rows)
  const from = sections?.from ?? previous
  const to = sections?.to ?? current
  const renamed = new Map<string, string>()
  const removed = new Set<string>()
  for (const [id, key] of from) {
    const next = to.get(id)
    if (next === undefined) removed.add(key)
    else if (key !== next) renamed.set(key, next)
  }
  // Keep saved content keys when a rebuild leaves no reliable matches.
  if (to.size && removed.size === from.size) return
  if (!folded.some(key => removed.has(key) || renamed.has(key))) return

  // Drop deleted branches before a surviving namesake takes their old key.
  return [...new Set(folded.filter(key => !removed.has(key)).map(key => renamed.get(key) ?? key))]
}
