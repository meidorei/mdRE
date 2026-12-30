/** Applies the tab newline policy before storing or comparing editor output. */
export const adjustTrailingNewlines = (
  markdown: string,
  trimTrailingNewlineOption: number,
  origin: 'source' | 'rendered' = 'rendered'
): string => {
  if (!markdown) {
    return ''
  }

  switch (trimTrailingNewlineOption) {
    case 0: {
      return trimTrailingNewlines(markdown)
    }
    case 1: {
      // MyRE appends a newline even for an empty paragraph. CodeMirror's
      // newline is literal, including when the file consists of one LF.
      const lastIndex = markdown.length - 1
      if (markdown[lastIndex] === '\n') {
        if (markdown.length === 1) {
          return origin === 'source' ? '\n' : ''
        } else if (markdown[lastIndex - 1] !== '\n') {
          return markdown
        }
      }

      markdown = trimTrailingNewlines(markdown)
      if (markdown.length === 0 && origin === 'rendered') {
        return ''
      }
      return markdown + '\n'
    }
    default:
      return markdown
  }
}

const trimTrailingNewlines = (text: string): string => {
  // Only inspect the suffix. Long blank runs inside the document can make
  // a forward regex retry the same run from every possible starting point.
  let end = text.length
  while (end > 0 && (text[end - 1] === '\n' || text[end - 1] === '\r')) end--
  return end === text.length ? text : text.slice(0, end)
}
