<template>
  <div class="editor-actions">
    <icon-tooltip
      :content="t('sideBar.icons.settings')"
      placement="top"
    >
      <button
        type="button"
        class="plain-button settings-button"
        :aria-label="t('sideBar.icons.settings')"
        @mousedown.prevent
        @click="projectStore.OPEN_SETTING_WINDOW()"
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path :d="menuIcons.filePreferencesMenuItem" />
        </svg>
      </button>
    </icon-tooltip>
    <icon-tooltip
      :content="t('menu.view.sourceCodeMode')"
      placement="top"
    >
      <span>
        <button
          type="button"
          class="plain-button source-mode-button"
          :aria-label="t('menu.view.sourceCodeMode')"
          :aria-pressed="preferencesStore.sourceCode && !currentFile?.readOnly"
          :disabled="!currentFile || currentFile.readOnly || currentFile.modeChanging"
          @mousedown.prevent
          @click="preferencesStore.REQUEST_VIEW_MODE('sourceCode')"
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path d="m7 6.6-5 5.4 5 5.4M17 6.6l5 5.4-5 5.4M14.3 3l-4.6 18" />
          </svg>
        </button>
      </span>
    </icon-tooltip>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import IconTooltip from '@/components/iconTooltip/index.vue'
import { menuIcons } from '@/components/titleBar/titleMenu'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'

const { t } = useI18n()
const { currentFile } = storeToRefs(useEditorStore())
const preferencesStore = usePreferencesStore()
const projectStore = useProjectStore()
</script>

<style scoped>
.editor-actions {
  display: flex;
  gap: 3px;
}
.editor-actions button {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--ui-secondary);
  border-radius: 7px;
  transition: background-color var(--ui-feedback), color var(--ui-feedback);
}
.editor-actions button:hover:not(:disabled) {
  color: var(--ui-ink);
  background: var(--ui-rest);
}
.editor-actions button:disabled { opacity: .45; }
.editor-actions svg {
  width: 19px;
  height: 19px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.source-mode-button[aria-pressed="true"] {
  position: relative;
  color: var(--ui-focus);
  background: var(--ui-selected);
}
.source-mode-button[aria-pressed="true"]::after {
  content: '';
  position: absolute;
  bottom: 2px;
  width: 12px;
  height: 2px;
  border-radius: 1px;
  background: currentColor;
}
</style>
