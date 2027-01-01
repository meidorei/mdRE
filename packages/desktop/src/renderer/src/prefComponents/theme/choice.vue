<template>
  <div
    :id="automatic ? 'setting-' + entry.key : undefined"
    class="theme-choice"
    :class="{ active }"
  >
    <component
      :is="automatic ? 'label' : 'button'"
      class="theme-card"
      :type="automatic ? undefined : 'button'"
      :for="automatic ? entry.key : undefined"
      :aria-label="automatic ? undefined : caption"
      :aria-pressed="automatic ? undefined : active"
      @click="choose"
    >
      <theme-preview :name="preview" />
      <span class="theme-caption">
        <el-icon aria-hidden="true">
          <Sunny v-if="entry.mode === 'light'" />
          <Moon v-else />
        </el-icon>
        {{ caption }}
        <el-icon
          v-if="active"
          class="active-mark"
          aria-hidden="true"
        >
          <CircleCheckFilled />
        </el-icon>
      </span>
    </component>
    <el-select
      v-if="automatic"
      :id="entry.key"
      :aria-label="caption"
      :model-value="configured"
      :placeholder="themeLabel(entry.mode)"
      :show-arrow="false"
      popper-class="pref-dropdown"
      @update:model-value="configure"
    >
      <el-option
        v-for="name in entry.options"
        :key="name"
        :value="name"
        :label="themeLabel(name)"
      />
    </el-select>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheckFilled, Moon, Sunny } from '@element-plus/icons-vue'
import type { ApplicationTheme } from 'common/theme'
import { preferenceLabel } from '../registry'
import ThemePreview from './preview.vue'
import { themeLabel, type ThemeMode } from './config'

const props = defineProps<{
  entry: ThemeMode
  automatic: boolean
  active: boolean
  saved: string
}>()
const emit = defineEmits<{
  choose: [name: ApplicationTheme, event: MouseEvent]
  configure: [name: ApplicationTheme]
}>()

// Resolve retired IDs for the preview without overwriting either stored choice.
const configured = computed(() => props.entry.options.find(name => name === props.saved))
const preview = computed(() => configured.value ?? props.entry.mode)
const caption = computed(() => props.automatic ? preferenceLabel(props.entry.key) : themeLabel(props.entry.mode))

const choose = (event: MouseEvent): void => {
  if (!props.automatic) emit('choose', preview.value, event)
}
const configure = (name: ApplicationTheme): void => {
  emit('configure', name)
}
</script>

<style scoped>
.theme-choice {
  display: grid;
  grid-template-rows: 1fr auto;
  gap: 8px;
  min-width: 0;
  --el-text-color-regular: var(--editorColor);
  --el-text-color-placeholder: var(--editorColor);
  --el-color-primary: var(--themeColor);
}
.theme-card {
  display: block;
  align-self: start;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ui-secondary);
  font: inherit;
  text-align: start;
  cursor: pointer;
  border-radius: 10px;
}
.theme-caption {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 10px 2px 0;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.theme-caption .el-icon {
  font-size: 16px;
}
.theme-card:hover .theme-preview {
  box-shadow: 0 0 0 2px var(--themeColor50);
}
.active .theme-preview {
  box-shadow: 0 0 0 2px var(--editorBgColor), 0 0 0 4px var(--themeColor);
}
.active .theme-caption {
  font-weight: 600;
  color: var(--ui-ink);
}
.active-mark {
  margin-inline-start: auto;
  color: var(--ui-focus);
}
.theme-card:focus-visible {
  outline: 2px solid var(--ui-focus);
  outline-offset: 6px;
}
</style>
