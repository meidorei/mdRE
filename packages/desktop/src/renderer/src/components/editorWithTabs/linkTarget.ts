export interface LinkTarget {
  kind: 'anchor' | 'document' | 'web' | 'file' | 'email' | 'phone'
  text: string
}

// Keep control characters and direction overrides out of the displayed destination.
const clean = (value: string): string =>
  value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '').trim()

function decode(value: string): string {
  try {
    return clean(decodeURIComponent(value))
  } catch {
    return clean(value)
  }
}

export function describeLink(
  raw: string,
  headings: readonly { githubSlug?: string; content?: string }[]
): LinkTarget | null {
  const href = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw
  if (!href) return null
  if (href.startsWith('#')) {
    const id = decode(href.slice(1))
    const heading = headings.find(item => item.githubSlug === id)
    return { kind: 'anchor', text: clean(heading?.content ?? '') || id || '#' }
  }
  if (/^https?:\/\//i.test(href)) {
    try {
      // Never include credentials, query parameters or fragments in the hint.
      return { kind: 'web', text: new URL(href).host }
    } catch {
      return null
    }
  }
  if (/^(mailto|tel):/i.test(href)) {
    const address = href.slice(href.indexOf(':') + 1).split('?')[0]
    return { kind: /^mailto:/i.test(href) ? 'email' : 'phone', text: decode(address) }
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(href) && !/^[a-z]:[\\/]/i.test(href)) return null

  const split = href.indexOf('#')
  const path = decode(split < 0 ? href : href.slice(0, split)).replace(/^\.[\\/]/, '')
  const anchor = split < 0 ? '' : decode(href.slice(split + 1))
  return {
    kind: window.fileUtils.hasMarkdownExtension(path) ? 'document' : 'file',
    text: anchor ? path + ' › ' + anchor : path
  }
}
