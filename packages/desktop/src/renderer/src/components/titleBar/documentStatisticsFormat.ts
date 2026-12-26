// Counts change on each edit and selection. Keep just the active locale,
// including when a bad preference falls back to English.
let numberFormat: { locale: string; formatter: Intl.NumberFormat } | undefined

export const formatCount = (value: number, locale: string): string => {
  if (!numberFormat || numberFormat.locale !== locale) {
    try {
      numberFormat = { locale, formatter: new Intl.NumberFormat(locale) }
    } catch {
      numberFormat = { locale, formatter: new Intl.NumberFormat('en') }
    }
  }
  return numberFormat.formatter.format(Number.isFinite(value) ? value : 0)
}

export const formatCountPair = (
  total: number,
  selection: number | undefined,
  locale: string
): string => {
  const formattedTotal = formatCount(total, locale)
  if (selection == null) return formattedTotal
  return `${formatCount(selection, locale)} / ${formattedTotal}`
}

export const formatTimestamp = (
  value: number | null | undefined,
  locale: string
): string | null => {
  if (value == null || !Number.isFinite(value) || value <= 0) return null

  const options: Intl.DateTimeFormatOptions = {
    dateStyle: 'medium',
    timeStyle: 'short'
  }
  try {
    return new Intl.DateTimeFormat(locale, options).format(value)
  } catch {
    return new Intl.DateTimeFormat('en', options).format(value)
  }
}
