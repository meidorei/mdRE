<template>
  <div class="pref-theme">
    <h4 v-if="!embedded">
      {{ t('preferences.theme.title') }}
    </h4>
    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.theme.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          id="setting-followSystemTheme"
          :description="preferenceLabel('followSystemTheme')"
          :bool="followSystemTheme"
          :notes="followSystemTheme ? t('preferences.theme.followSystemNote') : ''"
          :on-change="value => onSelectChange('followSystemTheme', value)"
        />
        <section
          id="setting-theme"
          class="theme-choices"
          :aria-label="preferenceLabel('theme')"
        >
          <theme-choice
            v-for="entry in themeModes"
            :key="entry.mode"
            :entry="entry"
            :automatic="followSystemTheme"
            :saved="store[entry.key]"
            :active="theme === entry.mode"
            @choose="selectTheme"
            @configure="name => onSelectChange(entry.key, name)"
          />
        </section>
      </template>
    </compound>
    <details
      id="setting-customCss"
      class="custom-css"
    >
      <summary>{{ preferenceLabel('customCss') }}</summary>
      <textarea
        class="custom-css-input"
        rows="10"
        :aria-label="preferenceLabel('customCss')"
        :value="customCss"
        @change="event => onSelectChange('customCss', (event.target as HTMLTextAreaElement).value)"
      />
    </details>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { ApplicationTheme } from 'common/theme'
import { rememberThemeClick } from '@/util/themeTransition'
import { usePreferencesStore, type PreferencesState } from '@/store/preferences'
import { preferenceLabel } from '../registry'
import Bool from '../common/bool/index.vue'
import Compound from '../common/compound/index.vue'
import ThemeChoice from './choice.vue'
import { themeModes } from './config'

defineProps<{ embedded?: boolean }>()
const { t } = useI18n()
const store = usePreferencesStore()
const { theme, followSystemTheme, customCss } = storeToRefs(store)
const selectTheme = (name: ApplicationTheme, event: MouseEvent): void => {
  rememberThemeClick(name, event)
  onSelectChange('theme', name)
}
const onSelectChange = (type: keyof PreferencesState, value: unknown): void => {
  store.SET_SINGLE_PREFERENCE({ type, value })
}
</script>

<style>
.custom-css {
  margin: 16px 0 0;
  color: var(--editorColor);
  font-size: 14px;
}
.custom-css summary {
  cursor: pointer;
  width: fit-content;
  padding-block: 3px;
}
.custom-css-input {
  width: 100%;
  box-sizing: border-box;
  margin-top: 12px;
  padding: 10px;
  border: 1px solid var(--editorColor10);
  border-radius: 4px;
  background: transparent;
  color: var(--editorColor);
  resize: vertical;
  font-family: monospace;
}
.theme-choices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(14px, 3cqi, 24px);
  margin: 16px 2px 0;
}
@container (max-width: 340px) {
  .theme-choices {
    grid-template-columns: 1fr;
  }
}
</style>
