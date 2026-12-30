<template>
  <setting-row :description="description">
    <button
      type="button"
      class="selected-theme"
      :aria-label="t('preferences.theme.chooseFor', { name: description })"
      @click="$emit('choose')"
    >
      <theme-preview :name="value" />
      <span class="selected-theme-label">
        {{ themeLabel(value) }} · {{ t('preferences.theme.chooseTheme') }}
      </span>
    </button>
  </setting-row>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import SettingRow from '../common/settingRow.vue'
import ThemePreview from './preview.vue'
import { themeLabel } from './config'
defineProps<{ description: string; value: string }>()
defineEmits<{ choose: [] }>()
const { t } = useI18n()
</script>

<style scoped>
.selected-theme {
  width: 100%;
  padding: 0;
  border: 1px solid var(--floatBorderColor);
  border-radius: 10px;
  overflow: hidden;
  background: transparent;
  color: var(--editorColor);
  cursor: pointer;
  font: inherit;
}
.selected-theme:focus-visible,
.selected-theme:hover {
  outline: 2px solid var(--themeColor);
  outline-offset: 2px;
}
.selected-theme-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 16px;
  background: var(--pref-control-fill);
  font-size: 13px;
  line-height: 20px;
}
.selected-theme-label::after {
  content: '';
  width: 6px;
  height: 6px;
  border-right: 1.5px solid currentColor;
  border-top: 1.5px solid currentColor;
  transform: rotate(45deg);
}
</style>
