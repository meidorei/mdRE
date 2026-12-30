<template>
  <setting-row
    class="pref-switch-item"
    :description="description"
    :notes="supportingNotes"
    :more="more"
    :disabled="disable"
    compact
  >
    <template #default="{ descriptionId }">
      <el-switch
        v-model="status"
        :aria-label="description"
        :aria-describedby="descriptionId"
        :disabled="disable"
        @keyup.space.prevent="handleSpace"
      />
    </template>
  </setting-row>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SettingRow from '../settingRow.vue'
import type { PrefControlBaseProps } from '../types'

interface BoolProps extends PrefControlBaseProps {
  bool: boolean
  onChange: (value: boolean) => void
  detailedDescription?: string
}

const props = withDefaults(defineProps<BoolProps>(), {
  description: '',
  notes: '',
  more: '',
  detailedDescription: '',
  disable: false
})

const supportingNotes = computed(() => [props.notes, props.detailedDescription].filter(Boolean).join(' '))

const status = computed({
  get: () => props.bool,
  set: (value: boolean | string | number) => props.onChange(Boolean(value))
})

// ElSwitch cancels the input's click. On Space, Chromium would then restore
// its old checked value after Vue has already applied the new preference.
const handleSpace = (event: KeyboardEvent): void => {
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.click()
}
</script>
