<template>
  <div
    v-if="item.type === 'separator'"
    role="separator"
    class="menu-divider"
  >
    <span v-if="item.label">{{ item.label }}</span>
  </div>
  <div
    v-else
    class="menu-row"
    @pointerenter="hover"
  >
    <button
      ref="button"
      type="button"
      :role="checkable ? 'menuitem' + item.type : 'menuitem'"
      tabindex="-1"
      :disabled="disabled"
      :aria-label="item.label"
      :aria-checked="checkable ? !!item.checked : undefined"
      :aria-haspopup="item.submenu ? 'menu' : undefined"
      :aria-expanded="item.submenu ? expanded : undefined"
      @click="pick"
    >
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path
          v-if="icon"
          :d="icon"
        />
      </svg>
      <span
        class="label"
        :title="item.label"
      >{{ item.label }}</span>
      <el-icon
        v-if="item.submenu"
        :class="{ rotated: expanded && inline }"
        aria-hidden="true"
      >
        <ArrowRight />
      </el-icon>
      <kbd v-else-if="item.accelerator">{{ acceleratorToLabel(item.accelerator, false) }}</kbd>
    </button>
    <div
      v-if="expanded && item.submenu"
      ref="panel"
      class="quick-menu"
      :class="{ inline, dense: item.submenu.length >= 20 }"
      role="menu"
      :aria-label="item.label"
    >
      <quick-menu-item
        v-for="(child, index) in item.submenu"
        :key="index"
        :item="child"
        :level="level + 1"
        :path="path"
        :compact="compact"
        @hover="emit('hover', $event)"
        @pick="emit('pick', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watchPostEffect } from 'vue'
import { ArrowRight } from '@element-plus/icons-vue'
import type { MenuTemplate, MenuTemplateItem } from '@shared/types/menu'
import { useEditorStore } from '@/store/editor'
import { acceleratorToLabel } from '@/util/accelerator'
import { menuIcons, type MenuTarget } from './titleMenu'

const props = defineProps<{ item: MenuTemplateItem; level: number; path: MenuTemplate; compact: boolean }>()
const emit = defineEmits<{ hover: [target: MenuTarget]; pick: [target: MenuTarget] }>()
const editor = useEditorStore()
const button = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const expanded = computed(() => props.path[props.level] === props.item)
const inline = computed(() => props.compact || props.level > 0)
const checkable = computed(() => props.item.type === 'checkbox' || props.item.type === 'radio')
const icon = computed(() => {
  if (checkable.value && props.item.checked) return 'm5 12 4.5 4.5L19 7'
  if (props.level && props.item.id !== 'fileExportHtmlMenuItem' && props.item.id !== 'fileExportPdfMenuItem') return ''
  return menuIcons[props.item.id ?? '']
})
const disabled = computed(() => {
  if (props.item.enabled === false) return true
  const file = editor.currentFile
  if (props.item.id === 'fileSaveMenuItem' || props.item.id === 'fileSaveAsMenuItem') {
    return !file || !!file.readOnly || !!file.modeChanging
  }
  if (props.item.id === 'fileExportMenuItem') return !file || !!file.modeChanging
  return false
})

const pick = (): void => {
  if (button.value && !disabled.value) emit('pick', { item: props.item, level: props.level, button: button.value })
}
const hover = (event: PointerEvent): void => {
  if (button.value && event.pointerType === 'mouse') {
    emit('hover', { item: props.item, level: props.level, button: button.value })
  }
}

watchPostEffect(() => {
  const child = panel.value
  if (!child || !button.value) return
  if (inline.value) {
    child.style.removeProperty('top')
    return
  }
  const top = button.value.getBoundingClientRect().top - 8
  child.style.top = Math.max(8, Math.min(top, window.innerHeight - child.offsetHeight - 8)) + 'px'
})
</script>

<style scoped>
.menu-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 6px 9px;
  color: var(--ui-secondary);
  font-size: 12px;
}
.menu-divider::after {
  content: '';
  flex: 1;
  border-top: 1px solid var(--ui-edge);
}
@media (pointer: fine) {
  .dense > .menu-row > button {
    min-height: 29px;
    padding-block: 4px;
  }
  .dense > .menu-divider {
    margin-block: 4px;
  }
}
button {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  align-items: center;
  gap: 11px;
  width: 100%;
  min-height: 36px;
  padding: 6px 11px;
  border: 0;
  border-radius: 7px;
  color: var(--ui-ink);
  background: transparent;
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  text-align: start;
  cursor: pointer;
  transition: background-color var(--ui-feedback);
}
.label {
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
}
svg, .el-icon, kbd {
  color: var(--ui-secondary);
}
kbd {
  font: inherit;
  font-size: 12px;
}
.rotated {
  transform: rotate(90deg);
}
button:enabled:hover,
button[aria-expanded="true"] {
  background: var(--ui-rest);
}
button:focus-visible {
  outline: 2px solid var(--ui-focus);
  outline-offset: -2px;
  background: var(--ui-selected);
}
button:enabled:active {
  background: var(--ui-active);
}
button:disabled {
  opacity: .48;
  cursor: default;
}
</style>
