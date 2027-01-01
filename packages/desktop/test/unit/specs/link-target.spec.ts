import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { describeLink } from '@/components/editorWithTabs/linkTarget'

describe('link destination hints', () => {
  beforeEach(() => {
    vi.stubGlobal('fileUtils', { hasMarkdownExtension: (file: string) => /\.md$/i.test(file) })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses the matching heading text and keeps unknown or malformed fragments readable', () => {
    const headings = [{ githubSlug: '使用-guide-1', content: '使用 Guide' }]
    expect(describeLink('#%E4%BD%BF%E7%94%A8-guide-1', headings)).toEqual({ kind: 'anchor', text: '使用 Guide' })
    expect(describeLink('#自定义', headings)).toEqual({ kind: 'anchor', text: '自定义' })
    expect(describeLink('#100%', headings)).toEqual({ kind: 'anchor', text: '100%' })
  })

  it.each([
    ['<./A B.md#目标>', 'document', 'A B.md › 目标'],
    ['../docs/part%231.MD#章节%202', 'document', '../docs/part#1.MD › 章节 2'],
    ['D:\\docs\\1.md', 'document', 'D:\\docs\\1.md'],
    ['./paper.pdf#page=3', 'file', 'paper.pdf › page=3'],
    ['./foo%E2%80%AE%0A.md', 'document', 'foo.md'],
    ['https://user:pass@example.org:8443/path?query=1#heading', 'web', 'example.org:8443'],
    ['mailto:me@example.org?subject=test', 'email', 'me@example.org'],
    ['tel:+123456', 'phone', '+123456']
  ])('classifies %s without exposing hidden details', (href, kind, text) => {
    expect(describeLink(href, [])).toEqual({ kind, text })
  })

  it.each(['', 'https://', 'sambesi://localhost/node', 'javascript:alert(1)'])('ignores unusable href %s', href => {
    expect(describeLink(href, [])).toBeNull()
  })
})
