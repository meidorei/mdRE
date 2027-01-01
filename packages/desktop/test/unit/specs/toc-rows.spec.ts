import { describe, expect, it, vi } from 'vitest'
import { shallowRef, watch } from 'vue'
import { remapTocFolds, tocBranchKeys, updateTocRows } from '@/components/sideBar/tocRows'
import { deriveKeyedToc } from '@/util/tocKeys'

const outline = (label: string, html: string) => deriveKeyedToc([
  { slug: 'one', label: 'Group', githubSlug: 'group', children: [
    { slug: 'two', label, labelHtml: html, githubSlug: label.toLowerCase() }
  ] },
  { slug: 'three', label: 'Note', githubSlug: 'note' }
])

describe('outline folds', () => {
  const original = new Map([['first', 'b'], ['second', 'c'], ['nested', 'sub']])
  const renamed = new Map([['first', 'c'], ['second', 'c-2'], ['nested', 'sub']])

  it('tracks both branches when renaming also changes the occurrence of the next heading', () => {
    expect(remapTocFolds(['b'], original, renamed)).toEqual(['c'])
    expect(remapTocFolds(['c'], original, renamed)).toEqual(['c-2'])
    const keys = ['b', 'sub', 'c']
    const result = remapTocFolds(keys, original, renamed)
    expect(result).toEqual(['c', 'sub', 'c-2'])
    expect(remapTocFolds(['c', 'sub', 'c-2'], renamed, original)).toEqual(keys)
    expect(keys).toEqual(['b', 'sub', 'c'])
  })

  const section = (slug: string, child: string, label = 'Chapter', childSlug = child) => ({
    slug, label, githubSlug: label.toLowerCase(), children: [{ slug: childSlug, label: child }]
  })

  it.each(['章节', 'Chapter'])('keeps only the surviving fold after deleting the first "%s" section', label => {
    const survivor = section('second', 'B', label)
    const before = updateTocRows([], deriveKeyedToc([section('first', 'A', label), survivor]))
    const after = updateTocRows(before, deriveKeyedToc([survivor]))
    const [first, second] = before.map(row => row.key)
    const previous = tocBranchKeys(before)
    const current = tocBranchKeys(after)

    expect(remapTocFolds([first], previous, current)).toEqual([])
    expect(remapTocFolds([second], previous, current)).toEqual([first])
    expect(remapTocFolds([first, second], previous, current)).toEqual([first])
  })

  it('tracks intact children across a heading merge, a source rebuild and their inverses', () => {
    const before = updateTocRows([], deriveKeyedToc([section('first', 'A'), section('second', 'B')]))
    const [first, second] = before.map(row => row.key)
    const previous = tocBranchKeys(before)
    for (const remaining of [section('first', 'B'), section('new', 'B', 'Chapter', 'new-child')]) {
      const after = updateTocRows(before, deriveKeyedToc([remaining]))
      const current = tocBranchKeys(after)
      expect(remapTocFolds([first], previous, current, { before, after })).toEqual([])
      expect(remapTocFolds([second], previous, current, { before, after })).toEqual([first])
      expect(remapTocFolds([first], current, previous, { before: after, after: before })).toEqual([second])
    }
  })

  it('uses intact child blocks even when identical sections share a parent', () => {
    const book = (...children: ReturnType<typeof section>[]) =>
      deriveKeyedToc([{ slug: 'root', label: 'Book', githubSlug: 'book', children }])
    const before = updateTocRows([], book(section('first', 'Sub', 'Chapter', 'a'), section('second', 'Sub', 'Chapter', 'b')))
    const after = updateTocRows(before, book(section('first', 'Sub', 'Chapter', 'b')))
    const [first, second] = before[0].children.map(row => row.key)
    const parent = before[0].key
    const previous = tocBranchKeys(before)
    const current = tocBranchKeys(after)
    expect(remapTocFolds([first], previous, current, { before, after })).toEqual([])
    expect(remapTocFolds([parent, second], previous, current, { before, after })).toEqual([parent, first])
    expect(remapTocFolds([first], current, previous, { before: after, after: before })).toEqual([second])
  })

  it('drops obsolete folds when the last branch is removed', () => {
    expect(remapTocFolds(['b', 'c'], original, new Map())).toEqual([])
  })

  it('leaves unrelated folds and a replacement set of live blocks alone', () => {
    expect(remapTocFolds(['sub'], original, renamed)).toBeUndefined()
    const replaced = new Map([['new-first', 'c'], ['new-second', 'c-2']])
    expect(remapTocFolds(['b', 'c'], original, replaced)).toBeUndefined()
    expect(remapTocFolds(['b', 'c-2'], original, renamed)).toEqual(['c', 'c-2'])
    expect(remapTocFolds(['c', 'c-2'], original, renamed)).toEqual(['c-2'])
  })
})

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
