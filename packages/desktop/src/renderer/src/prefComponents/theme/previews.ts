import baseStyle from '@/assets/styles/index.css?inline'
import darkStyle from '@/assets/themes/dark.theme.css?inline'

export const themePreviewStyle = (name: string): Record<string, string> => {
  const source = name === 'dark' ? baseStyle + darkStyle : baseStyle
  const variables = new Map<string, string>()
  for (const match of source.matchAll(/--(editorBgColor|editorColor|themeColor|sideBarBgColor)\s*:\s*([^;]+);/g)) {
    variables.set(match[1], match[2].trim())
  }
  return {
    background: variables.get('editorBgColor') ?? 'transparent',
    color: variables.get('editorColor') ?? 'inherit',
    '--preview-accent': variables.get('themeColor') ?? 'currentColor',
    '--preview-sidebar': variables.get('sideBarBgColor') ?? 'transparent'
  }
}
