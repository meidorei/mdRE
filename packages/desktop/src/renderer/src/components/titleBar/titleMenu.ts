import type { MenuTemplate, MenuTemplateItem } from '@shared/types/menu'

export interface MenuTarget {
  item: MenuTemplateItem
  level: number
  button: HTMLButtonElement
}

export const menuIcons: Record<string, string> = {
  fileNewTabMenuItem: 'M6 2.7h8.1l5.4 5.4v11.5a1.7 1.7 0 0 1-1.7 1.7H6a1.7 1.7 0 0 1-1.7-1.7V4.4A1.7 1.7 0 0 1 6 2.7ZM13.6 3v5.3H19M9 14h6M12 11v6',
  fileOpenMenuItem: 'M3 17V6a2 2 0 0 1 2-2h4.5L12 6.7h6A2 2 0 0 1 20 8.6V10M3 18.1l2.35-7a1.6 1.6 0 0 1 1.5-1.1h13.7a1.1 1.1 0 0 1 1.05 1.4l-2.1 7.1a2 2 0 0 1-1.88 1.4H4.7A1.7 1.7 0 0 1 3 18.1Z',
  fileSaveMenuItem: 'M5.6 3h10.2L21 8.2v10.1a2.7 2.7 0 0 1-2.7 2.7H5.7A2.7 2.7 0 0 1 3 18.3V5.6A2.6 2.6 0 0 1 5.6 3ZM8 3.5V9h7V3.5M7.6 20.3V14a1 1 0 0 1 1-1h6.8a1 1 0 0 1 1 1v6.3',
  fileExportMenuItem: 'M12 15V2.9m-4.7 4.7L12 2.9l4.7 4.7M5.8 10H5a2 2 0 0 0-2 2v6.7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V12a2 2 0 0 0-2-2h-.8',
  commandPaletteMenuItem: 'M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM6.5 9l3.1 3-3.1 3m6.3.2h4.7',
  filePreferencesMenuItem: 'm10.2 2.4 3.6 0 .7 2.4 1.8 1 2.5-.6 1.8 3.2-1.7 1.9v3.4l1.7 1.9-1.8 3.2-2.5-.6-1.8 1-.7 2.4h-3.6l-.7-2.4-1.8-1-2.5.6-1.8-3.2 1.7-1.9v-3.4L3.4 8.4l1.8-3.2 2.5.6 1.8-1zM15.4 12a3.4 3.4 0 1 1-6.8 0 3.4 3.4 0 0 1 6.8 0',
  fileExportPdfMenuItem: 'M13.5 2.5H6A1.5 1.5 0 0 0 4.5 4v16A1.5 1.5 0 0 0 6 21.5h12a1.5 1.5 0 0 0 1.5-1.5V8.5zM13.5 3v5.5H19M8 13h8m-8 3.5h5',
  fileExportHtmlMenuItem: 'm7 6.6-5 5.4 5 5.4M17 6.6l5 5.4-5 5.4M14.3 3l-4.6 18',
  fileMenu: 'M5 3h9l5.5 5.5V20A1.5 1.5 0 0 1 18 21.5H5A1.5 1.5 0 0 1 3.5 20V4.5A1.5 1.5 0 0 1 5 3Zm8.5.3V9H19M8 13h7M8 17h5',
  editMenu: 'm4 15-1 6 6-1L20 9a2.8 2.8 0 0 0 0-4l-1-1a2.8 2.8 0 0 0-4 0ZM13 6l5 5',
  viewMenu: 'M2 12S5.5 5 12 5s10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  windowMenu: 'M4 3.5h16a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 19V5A1.5 1.5 0 0 1 4 3.5ZM3 9h18M6.5 6.3h.1M10 6.3h.1',
  helpMenu: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM9 9a3 3 0 1 1 4.3 2.7c-.9.5-1.3.9-1.3 2.3m0 3.2h.01'
}

// Only rearrange the title-bar snapshot. Both shortcuts and nested entries
// keep their host command IDs, enabled states and current accelerators.
export const titleMenu = (menu: MenuTemplate): MenuTemplate => {
  const file = menu.find(item => item.id === 'fileMenu')?.submenu
  const view = menu.find(item => item.id === 'viewMenu')?.submenu
  const edit = menu.find(item => item.id === 'editMenu')?.submenu
  if (!file || !view || !edit) return menu

  const formats = file.find(item => item.id === 'fileConvertMenuItem')
  const output = file.find(item => item.id === 'fileExportMenuItem')
  const fileItems = file.slice()
  if (output?.submenu) {
    const choices = [...output.submenu]
    const pdf = choices.findIndex(item => item.id === 'fileExportPdfMenuItem')
    if (pdf > 0) choices.unshift(...choices.splice(pdf, 1))
    if (formats?.submenu?.length) {
      choices.push({ type: 'separator', label: formats.label }, ...formats.submenu)
      fileItems.splice(fileItems.indexOf(formats), 1)
    }
    fileItems[fileItems.indexOf(output)] = { ...output, submenu: choices }
  }

  const formatting = menu.filter(item => item.id === 'paragraphMenuEntry' || item.id === 'formatMenuItem')
  const groups = menu.filter(item => item.id !== 'themeMenu' && !formatting.includes(item)).map(item => {
    if (item.id === 'fileMenu') return { ...item, submenu: fileItems }
    if (item.id === 'editMenu' && formatting.length) {
      return { ...item, submenu: [...edit, { type: 'separator' as const }, ...formatting] }
    }
    return item
  })
  const commands = [...fileItems, ...view]
  const shortcuts = (ids: string[]): MenuTemplate => ids.map(id => commands.find(item => item.id === id))
    .filter((item): item is MenuTemplateItem => !!item)
  return [
    ...shortcuts(['fileNewTabMenuItem', 'fileOpenMenuItem', 'fileSaveMenuItem', 'fileExportMenuItem']),
    { type: 'separator' }, ...groups, { type: 'separator' },
    ...shortcuts(['commandPaletteMenuItem', 'filePreferencesMenuItem'])
  ]
}
