import { describe, expect, it, vi } from 'vitest'
import { shallowRef, watch } from 'vue'
import { updateTocRows } from '@/components/sideBar/tocRows'
import { deriveKeyedToc } from '@/util/tocKeys'

const outline = (label: string, html: string) => deriveKeyedToc([
  { slug: 'one', label: 'Group', githubSlug: 'group', children: [
    { slug: 'two', label, labelHtml: html, githubSlug: label.toLowerCase() }
  ] },
  { slug: 'three', label: 'Note', githubSlug: 'note' }
])

describe('outline rows', () => {
  it('updates the edited label without replacing the tree or invalidating an unaffected label', () => {
    const rows = shallowRef(updateTocRows([], outline('Intro', 'Intro')))
    const group = rows.value[0]
    const child = group.children[0]
    const treeKey = child.treeKey
    const rebuild = vi.fn()
    const other = vi.fn()
    const changed = vi.fn()
    const stop = [
      watch(rows, rebuild, { deep: true, flush: 'sync' }),
      watch(() => rows.value[1].label, other, { flush: 'sync' }),
      watch(() => child.labelHtml, changed, { flush: 'sync' })
    ]
    try {
      rows.value = updateTocRows(rows.value, outline('Intro', '<em>Intro</em>'))
      rows.value = updateTocRows(rows.value, outline('Note', '<strong>Note</strong>'))
      expect(rebuild).not.toHaveBeenCalled()
      expect(other).not.toHaveBeenCalled()
      expect(changed).toHaveBeenCalledTimes(2)
      expect(rows.value[0]).toBe(group)
      expect(group.children[0]).toBe(child)
      expect(child).toMatchObject({
        treeKey, slug: 'two', label: 'Note', labelHtml: '<strong>Note</strong>', key: '["note",0]'
      })
      expect(rows.value[1].key).toBe('["note",1]')
      rows.value = updateTocRows(rows.value, outline('Intro', 'Intro'))
      expect(rows.value[1].key).toBe('["note",0]')
      expect(child.treeKey).toBe(treeKey)
    } finally {
      stop.forEach(dispose => dispose())
    }
  })

  it('rebuilds on reordering, reparenting, removal and new block identities without mutating the old rows', () => {
    const original = outline('Intro', 'Intro')
    const rows = updateTocRows([], original)
    const [parent, sibling] = original
    const child = parent.children[0]
    const nested = [{ ...parent, children: [sibling] }, child]
    for (const next of [
      [sibling, parent],
      nested,
      [parent, child, sibling],
      [parent],
      [{ ...parent, label: 'Pending' }, { ...sibling, slug: 'new' }],
      []
    ]) {
      const result = updateTocRows(rows, next)
      expect(result).not.toBe(rows)
      expect(result.map(r => r.slug)).toEqual(next.map(n => n.slug))
      expect(result[0]?.children.map(r => r.slug)).toEqual(next[0]?.children.map(n => n.slug))
      expect(rows[0].label).toBe('Group')
      expect(rows[0].children[0].label).toBe('Intro')
    }
  })

  it('keeps absent, repeated and unusual block ids distinct across the whole tree', () => {
    const input = deriveKeyedToc([
      { slug: 'same', children: [{ slug: 'same' }, { slug: '__proto__' }] },
      { slug: '' }, {}, { slug: 'key:["heading",1]' }
    ])
    const rows = updateTocRows([], input)
    const keys = rows.flatMap(r => [r.treeKey, ...r.children.map(child => child.treeKey)])
    expect(new Set(keys).size).toBe(6)
    expect(keys).not.toContain('__proto__')
    expect(updateTocRows(rows, input)).not.toBe(rows)
  })
})
