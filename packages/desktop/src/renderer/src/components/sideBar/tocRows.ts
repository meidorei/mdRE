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

// Content keys are numbered in document order. Resolve every change against
// the same snapshot so B → C and C → C(2) do not move the first fold twice.
export const remapTocFolds = (
  folded: readonly string[],
  previous: ReadonlyMap<string, string>,
  current: ReadonlyMap<string, string>
): string[] | undefined => {
  const changed = new Map<string, string>()
  for (const [treeKey, key] of previous) {
    const next = current.get(treeKey)
    if (next && key !== next) changed.set(key, next)
  }
  if (!folded.some(key => changed.has(key))) return
  return [...new Set(folded.map(key => changed.get(key) ?? key))]
}
