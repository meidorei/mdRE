import { onUnmounted, watch, type Ref } from 'vue'
import type { ThemeOrigin } from '@shared/types/ipc'
import { resolveApplicationTheme } from 'common/theme'
import { THEME_STYLE_ID } from '@/config'
import { addThemeStyle } from './theme'

// The picker updates its own store immediately. The palette goes through
// the host first. Use the click that selected the theme in either case.
let click: { theme: string; point: ThemeOrigin } | undefined

export const rememberThemeClick = (theme: string, event: MouseEvent): void => {
  click = event.detail && theme !== document.getElementById(THEME_STYLE_ID)?.dataset.theme
    ? { theme, point: [event.clientX / innerWidth, event.clientY / innerHeight] }
    : undefined
}

const reveal = (root: HTMLElement, [x, y]: ThemeOrigin): Animation => {
  const cx = Math.round(x * innerWidth)
  const cy = Math.round(y * innerHeight)
  const radius = Math.ceil(Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy)))
  const center = `${cx}px ${cy}px`
  return root.animate(
    { clipPath: [`circle(0px at ${center})`, `circle(${radius}px at ${center})`] },
    { pseudoElement: '::view-transition-new(root)', duration: 700, easing: 'cubic-bezier(.7, 0, .18, 1)' }
  )
}

export const useThemeTransition = (theme: Ref<string>): void => {
  let origin: ThemeOrigin | null = null
  let active: ViewTransition | undefined
  let animation: Animation | undefined
  const root = document.documentElement
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const stop = window.electron.ipcRenderer.on('mt::user-preference', (_event, patch, point) => {
    const next = (patch as { theme?: string }).theme
    if (next && resolveApplicationTheme(next) !== theme.value) origin = point ?? null
  })
  const clear = (): void => {
    // A resize can end the transition while WebView2 is still animating its
    // discarded snapshot. Release that animation before the next capture.
    animation?.cancel()
    animation = undefined
    active = undefined
    root.classList.remove('theme-reveal')
  }
  const skip = (): void => {
    if (!active) return
    const transition = active
    clear()
    transition.skipTransition()
  }
  motion.addEventListener('change', skip)
  onUnmounted(() => {
    stop()
    motion.removeEventListener('change', skip)
    click = undefined
    skip()
  })

  watch(theme, async value => {
    const point = click?.theme === value ? click.point : origin
    click = undefined
    origin = null
    skip()
    // Bootstrap and the first preference snapshot can both set the same theme.
    const current = document.getElementById(THEME_STYLE_ID)?.dataset.theme
    if (current === value) return
    if (!current || document.hidden || motion.matches || !document.startViewTransition) {
      addThemeStyle(value)
      return
    }

    let transition: ViewTransition
    try {
      transition = document.startViewTransition(() => {
        // Skipped transitions still run their update callback.
        if (theme.value === value) addThemeStyle(value)
      })
    } catch {
      addThemeStyle(value)
      return
    }
    root.classList.add('theme-reveal')
    active = transition
    try {
      await transition.ready
      if (active === transition) animation = reveal(root, point ?? [0.5, 0.5])
    } catch {
      // A hidden window or a new selection can cancel the snapshot.
      transition.skipTransition()
    }
    try {
      await transition.finished
    } finally {
      if (active === transition) clear()
    }
  })
}
