<template>
  <Teleport to="body">
    <div
      ref="menu"
      class="quick-menu"
      role="menu"
      tabindex="-1"
      :aria-busy="!items.length"
      :aria-label="t('titleBar.applicationMenu')"
      @keydown.stop="navigate"
      @mousedown.prevent
      @click.stop
      @contextmenu.prevent
      @pointerleave="cancelHover"
    >
      <quick-menu-item
        v-for="(item, index) in items"
        :key="index"
        :item="item"
        :level="0"
        :path="path"
        :compact="compact"
        @hover="hover"
        @pick="pick"
      />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MenuTemplate } from '@shared/types/menu'
import QuickMenuItem from './quickMenuItem.vue'
import { titleMenu, type MenuTarget } from './titleMenu'

const props = defineProps<{ anchor: HTMLButtonElement }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const menu = ref<HTMLElement>()
const items = shallowRef<MenuTemplate>([])
const path = shallowRef<MenuTemplate>([])
const smallWindow = window.matchMedia('(max-width: 580px), (max-height: 510px)')
const compact = ref(smallWindow.matches)
const resize = (): void => {
  compact.value = smallWindow.matches
}
const previous = document.activeElement
const restoreFocus = (): void => {
  if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
}
const close = (): void => {
  restoreFocus()
  emit('close')
}

const rowSelector = ':scope > .menu-row > button:enabled'
let hoverTimer: number | undefined
const cancelHover = (): void => {
  window.clearTimeout(hoverTimer)
}
const hover = ({ item, level, button }: MenuTarget): void => {
  cancelHover()
  // Expanding an inline list on hover would move the target under the pointer.
  if (compact.value || level || path.value[0] === item) return
  const expand = (): void => {
    if (menu.value?.querySelector('.quick-menu :focus')) menu.value.focus()
    path.value = item.submenu && !button.disabled ? [item] : []
  }
  // Allow diagonal travel from a row into its submenu.
  if (path.value.length) hoverTimer = window.setTimeout(expand, 220)
  else expand()
}

const pick = async({ item, level, button }: MenuTarget): Promise<void> => {
  cancelHover()
  if (!item.submenu) {
    close()
    if (item.commandId !== undefined) window.electron.ipcRenderer.send('mt::menu::activate-item', item.commandId)
    return
  }
  if ((level || compact.value) && path.value[level] === item) {
    path.value = path.value.slice(0, level)
    button.focus()
    return
  }
  path.value = [...path.value.slice(0, level), item]
  await nextTick()
  button.nextElementSibling?.querySelector<HTMLButtonElement>(rowSelector)?.focus()
}

const navigate = (event: KeyboardEvent): void => {
  cancelHover()
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const group = target.closest('[role="menu"]')
  if (!group) return
  const { key } = event
  if (key === 'Tab') {
    close()
    return
  }
  if (key === 'Escape' || key === 'ArrowLeft') {
    event.preventDefault()
    if (path.value.length) {
      const expanded = menu.value?.querySelectorAll<HTMLButtonElement>('[aria-expanded="true"]')
      path.value = path.value.slice(0, -1)
      expanded?.[expanded.length - 1]?.focus()
    } else if (key === 'Escape') close()
    return
  }
  if (key === 'ArrowRight' && target instanceof HTMLButtonElement && target.hasAttribute('aria-haspopup')) {
    event.preventDefault()
    if (target.getAttribute('aria-expanded') === 'true') {
      target.nextElementSibling?.querySelector<HTMLButtonElement>(rowSelector)?.focus()
    } else target.click()
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return
  event.preventDefault()
  const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>(rowSelector))
  if (!buttons.length) return
  if (group === menu.value) path.value = []
  const index = buttons.indexOf(target as HTMLButtonElement)
  let next = index + 1
  if (key === 'ArrowUp') next = Math.max(0, index) - 1
  if (key === 'Home') next = 0
  if (key === 'End') next = -1
  buttons.at(next % buttons.length)?.focus()
}

const dismiss = (event: Event): void => {
  if (event.target instanceof Node && (props.anchor.contains(event.target) || menu.value?.contains(event.target))) return
  emit('close')
}
onMounted(async() => {
  menu.value?.focus()
  document.addEventListener('pointerdown', dismiss, true)
  document.addEventListener('focusin', dismiss)
  window.addEventListener('blur', dismiss)
  smallWindow.addEventListener('change', resize)
  try {
    const entries = await window.electron.ipcRenderer.invoke('mt::menu::application-items')
    if (!menu.value) return
    if (!entries.length) throw new Error('Application menu is empty')
    items.value = titleMenu(entries)
    await nextTick()
    if (previous === props.anchor) menu.value?.querySelector('button')?.focus()
  } catch (error) {
    console.error('Could not load application menu', error)
    if (menu.value) {
      close()
      window.electron.windowControl.popupApplicationMenu({ x: 23, y: 20 })
    }
  }
})
onBeforeUnmount(() => {
  cancelHover()
  document.removeEventListener('pointerdown', dismiss, true)
  document.removeEventListener('focusin', dismiss)
  window.removeEventListener('blur', dismiss)
  smallWindow.removeEventListener('change', resize)
  if (menu.value?.contains(document.activeElement)) restoreFocus()
})
</script>

<style scoped>
.quick-menu,
.quick-menu :deep(.quick-menu) {
  position: fixed;
  top: calc(var(--titleBarHeight) + 6px);
  left: 8px;
  z-index: 2000;
  box-sizing: border-box;
  outline: none;
  width: min(264px, 100vw - 16px);
  max-height: calc(100vh - var(--titleBarHeight) - 14px);
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--editorColor30) transparent;
  padding: 8px;
  border-radius: 13px;
  color: var(--ui-ink);
  background: var(--floatBgColor);
  box-shadow: var(--ui-shadow);
  user-select: none;
  -webkit-app-region: no-drag;
}
.quick-menu:empty { opacity: 0; pointer-events: none; }
.quick-menu :deep(.quick-menu) {
  left: 276px;
  width: 296px;
}
.quick-menu :deep(.quick-menu.inline) {
  position: static;
  width: auto;
  max-height: none;
  overflow: visible;
  box-shadow: none;
  padding: 0 0 0 10px;
}
@media (prefers-reduced-motion: no-preference) {
  .quick-menu,
  .quick-menu :deep(.quick-menu) {
    animation: menu-in 125ms ease-out;
  }
}
@keyframes menu-in {
  from { opacity: 0; }
}
</style>
