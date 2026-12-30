import { MarkdownToHtml } from '@myre/core'

const markdownToHtml = async(markdown: string): Promise<string> => {
  return new MarkdownToHtml(markdown).renderHtml()
}

export default markdownToHtml
