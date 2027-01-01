<template>
  <div
    v-show="target"
    class="link-hint"
    role="status"
    aria-live="polite"
    aria-atomic="true"
    dir="ltr"
  >
    <template v-if="target">
      <span class="link-hint-kind">{{ t('editor.linkHint.' + target.kind) }}</span>
      <span aria-hidden="true"> · </span>
      <bdi :dir="target.kind === 'anchor' ? 'ltr' : 'rtl'"><span dir="ltr">{{ target.text }}</span></bdi>
    </template>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import { describeLink, type LinkTarget } from './linkTarget'

const props = defineProps<{ editor: HTMLElement }>()
const { t } = useI18n()
const editorStore = useEditorStore()
const target = shallowRef<LinkTarget | null>(null)
const listeners = new AbortController()
let active: HTMLElement | null = null
let timer: number | undefined

function clear(): void {
  window.clearTimeout(timer)
  active = null
  target.value = null
}

function findLink(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null
  return node.closest<HTMLElement>('span.mu-link, a.mu-inline-rule, .mu-html-preview a[href], [role="link"][href]')
}

function destination(link: HTMLElement): string {
  if (link.matches('.mu-link, .mu-reference-link') && link.previousElementSibling?.matches('.mu-gray')) {
    return ''
  }
  // myRE may set a property on a span. Never fall back to unsanitized data-raw
  // or to an anchor's absolute URL resolved against the WebView origin.
  const href = link.getAttribute('href')
  if (href !== null) return href
  return link instanceof HTMLSpanElement && 'href' in link && typeof link.href === 'string' ? link.href : ''
}

function show(link: HTMLElement, keyboard: boolean): void {
  clear()
  const href = destination(link)
  if (!href) return
  active = link
  timer = window.setTimeout(() => {
    const hoveredOrFocused = keyboard ? document.activeElement === link : link.matches(':hover')
    if (!hoveredOrFocused || !link.isConnected || destination(link) !== href) {
      clear()
      return
    }
    const info = describeLink(href, editorStore.listToc)
    if (info?.text) target.value = info
  }, keyboard ? 0 : 125)
}

onMounted(() => {
  const editor = props.editor
  const options = { capture: true, passive: true, signal: listeners.signal }
  editor.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || event.buttons) {
      clear()
      return
    }
    if (event.target instanceof Node && active?.contains(event.target)) return
    const link = findLink(event.target)
    if (link) show(link, false)
    else if (active) clear()
  }, options)
  editor.addEventListener('pointerout', event => {
    if (active && !(event.relatedTarget instanceof Node && active.contains(event.relatedTarget))) clear()
  }, options)
  editor.addEventListener('focusin', event => {
    const link = findLink(event.target)
    if (link?.matches(':focus-visible') && link.closest('.mu-read-only')) show(link, true)
    else clear()
  }, options)
  // A delayed scroll event may arrive after the next pointermove. The timer
  // rechecks :hover before displaying a pending destination.
  editor.addEventListener('scroll', () => {
    if (target.value) clear()
  }, options)
  for (const name of ['keydown', 'pointerdown', 'pointercancel', 'contextmenu', 'dragstart', 'beforeinput', 'focusout', 'visibilitychange']) {
    document.addEventListener(name, clear, options)
  }
  window.addEventListener('blur', clear, options)
  window.addEventListener('resize', clear, options)
})

// A file watcher can replace the document under a stationary pointer.
watch([() => editorStore.currentFile?.readOnly, () => editorStore.currentFile?.markdown], clear)
onBeforeUnmount(() => {
  listeners.abort()
  clear()
})
</script>

<style>
.link-hint {
  display: none;
}

@media screen {
  /* Reserve the bottom margin even while hidden so hovering never scrolls the document. */
  .editor-wrapper:has(> .link-hint) .editor-component {
    height: calc(100% - 31px);
  }
  .link-hint {
    position: absolute;
    left: 12px;
    bottom: 3px;
    display: inline-flex;
    align-items: baseline;
    max-width: min(640px, calc(100% - 28px));
    box-sizing: border-box;
    padding: 3px 9px;
    gap: 7px;
    border: 1px solid color-mix(in srgb, var(--editorColor) 12%, transparent);
    border-radius: 5px;
    background: color-mix(in srgb, var(--editorColor) 3%, var(--editorBgColor));
    color: var(--editorColor);
    font: 13px/18px "Segoe UI", "Microsoft YaHei UI", sans-serif;
    white-space: nowrap;
    pointer-events: none;
    user-select: none;
  }
  .link-hint-kind {
    color: #126949;
    font-weight: 600;
  }
  body.dark .link-hint-kind {
    color: #91c6fe;
  }
  .link-hint [aria-hidden] {
    opacity: .56;
  }
  .link-hint bdi {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .link-hint bdi > span {
    unicode-bidi: isolate;
  }
}
@media screen and (prefers-reduced-motion: no-preference) {
  .link-hint {
    animation: reveal-link-hint 80ms ease-out;
  }
  @keyframes reveal-link-hint {
    from { opacity: 0; }
    to { opacity: 1; }
  }
}
</style>
