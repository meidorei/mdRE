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
