<template>
  <el-popover
    v-model:visible="visible"
    trigger="hover"
    placement="bottom-end"
    :persistent="hasOpened"
    :width="280"
    :show-arrow="false"
    popper-class="document-statistics-popover"
    @before-enter="retainPanel"
    @show="refreshFileInfo"
  >
    <template #reference>
      <el-button
        class="word-count document-statistics-trigger title-no-drag"
        text
        :aria-label="t('titleBar.documentStatistics.open')"
        @click.stop="handleMetricClick"
      >
        <span class="document-statistics-trigger__label">{{ triggerLabel }}</span>{{ ' ' }}
        <span class="document-statistics-trigger__value">{{ triggerCount }}</span>
      </el-button>
    </template>

    <div
      class="document-statistics"
      role="dialog"
      :aria-label="t('titleBar.documentStatistics.title')"
    >
      <section class="document-statistics__section">
        <el-text
          class="document-statistics__heading"
          tag="div"
          type="info"
          size="small"
        >
          {{ t('titleBar.documentStatistics.title') }}
        </el-text>
        <div class="document-statistics__metrics">
          <div
            v-for="row in metricRows"
            :key="row.key"
            class="document-statistics__metric"
          >
            <span class="document-statistics__label">{{ row.label }}</span>
            <span class="document-statistics__value">{{ row.value }}</span>
          </div>
        </div>
      </section>

      <el-divider class="document-statistics__divider" />

      <section class="document-statistics__section">
        <div class="document-statistics__file-row document-statistics__reading-mode">
          <label
            class="document-statistics__file-label"
            for="document-reading-mode"
          >
            <el-icon class="document-statistics__icon"><Lock /></el-icon>
            {{ t('readingMode.title') }}
          </label>
          <el-switch
            id="document-reading-mode"
            class="document-statistics__mode-switch"
            :model-value="readOnly"
            :loading="modeChanging"
            :aria-label="t('readingMode.title')"
            @change="handleReadingChange"
          />
        </div>
      </section>

      <el-divider class="document-statistics__divider" />

      <section class="document-statistics__section">
        <el-text
          class="document-statistics__heading"
          tag="div"
          type="info"
          size="small"
        >
          {{ t('titleBar.documentStatistics.fileInformation') }}
        </el-text>
        <div class="document-statistics__file-info">
          <div class="document-statistics__file-row">
            <span class="document-statistics__file-label">
              <el-icon class="document-statistics__icon"><Calendar /></el-icon>
              {{ t('titleBar.documentStatistics.created') }}
            </span>
            <span class="document-statistics__file-value">{{ createdText }}</span>
          </div>
          <div class="document-statistics__file-row">
            <span class="document-statistics__file-label">
              <el-icon class="document-statistics__icon"><Clock /></el-icon>
              {{ t('titleBar.documentStatistics.lastModified') }}
            </span>
            <span class="document-statistics__file-value">{{ modifiedText }}</span>
          </div>
        </div>
      </section>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Calendar, Clock, Lock } from '@element-plus/icons-vue'
import type { FileWordCount } from '@shared/types/files'
import { formatCountPair, formatTimestamp } from './documentStatisticsFormat'
import { loadStatMetric, saveStatMetric, type StatMetric } from './documentStatisticsPersistence'

const props = defineProps<{
  pathname?: string
  wordCount?: FileWordCount | null
  selectionWordCount?: FileWordCount | null
  isSaved?: boolean
  readOnly?: boolean
  modeChanging?: boolean
}>()

const emit = defineEmits<{
  'toggle-reading': [readOnly: boolean]
}>()

const { t, locale } = useI18n()

const handleReadingChange = (value: boolean | string | number): void => {
  emit('toggle-reading', Boolean(value))
}

interface MetricConfig {
  labelKey: string
}

const METRIC_KEYS: readonly StatMetric[] = ['word', 'character', 'paragraph', 'all']
const METRIC_CYCLE: readonly StatMetric[] = ['word', 'paragraph', 'character', 'all']
const METRIC_CONFIG: Record<StatMetric, MetricConfig> = {
  word: {
    labelKey: 'menu.counter.words'
  },
  character: {
    labelKey: 'menu.counter.characters'
  },
  paragraph: {
    labelKey: 'menu.counter.paragraphs'
  },
  all: {
    labelKey: 'menu.counter.charactersWithSpaces'
  }
}

const visible = ref(false)
const hasOpened = ref(false)

// Mount lazily, then keep the switch that owns the collapsed selection when
// the reader dismisses this popover. Removing it moves the anchor into <body>.
const retainPanel = (): void => {
  hasOpened.value = true
}

const activeMetric = ref<StatMetric>(loadStatMetric())
const fileInfo = ref<{ createdAt: number | null; modifiedAt: number | null } | null>(null)
let fileInfoRequest = 0

const metricRows = computed(() => {
  const metrics = props.wordCount
  if (!metrics) return []

  return METRIC_KEYS.map((key) => ({
    key,
    label: t(METRIC_CONFIG[key].labelKey),
    value: formatCountPair(metrics[key], props.selectionWordCount?.[key], locale.value)
  }))
})

const triggerLabel = computed(() => t(METRIC_CONFIG[activeMetric.value].labelKey))
const triggerCount = computed(() =>
  formatCountPair(
    props.wordCount?.[activeMetric.value] ?? 0,
    props.selectionWordCount?.[activeMetric.value],
    locale.value
  )
)

const handleMetricClick = (): void => {
  const index = METRIC_CYCLE.indexOf(activeMetric.value)
  activeMetric.value = METRIC_CYCLE[(index + 1) % METRIC_CYCLE.length]!
}

const createdText = computed(
  () =>
    formatTimestamp(fileInfo.value?.createdAt, locale.value) ??
    t('titleBar.documentStatistics.unavailable')
)
const modifiedText = computed(
  () =>
    formatTimestamp(fileInfo.value?.modifiedAt, locale.value) ??
    t('titleBar.documentStatistics.unavailable')
)

const refreshFileInfo = async (): Promise<void> => {
  const pathname = props.pathname
  const request = ++fileInfoRequest
  if (!pathname) {
    fileInfo.value = null
    return
  }

  try {
    const stats = await window.fileUtils.stat(pathname)
    if (request !== fileInfoRequest) return
    fileInfo.value = {
      createdAt: stats.birthtimeMs > 0 ? stats.birthtimeMs : null,
      modifiedAt: stats.mtimeMs > 0 ? stats.mtimeMs : null
    }
  } catch {
    if (request === fileInfoRequest) fileInfo.value = null
  }
}

watch(activeMetric, saveStatMetric)

watch(
  () => props.pathname,
  () => {
    fileInfoRequest += 1
    fileInfo.value = null
  }
)

watch(
  () => props.isSaved,
  (saved, wasSaved) => {
    if (saved && !wasSaved && visible.value) void refreshFileInfo()
  }
)
</script>

<style scoped>
.document-statistics-trigger.el-button {
  -webkit-app-region: no-drag;
  padding: 0 7px;
  border-radius: 6px;
  color: var(--ui-secondary);
  margin-right: 0;
  font-variant-numeric: tabular-nums;
  height: 26px;
  font-weight: 400;
  font-size: 13px;
  line-height: 24px;
  transition: background-color 0.2s ease-in-out;
}

.document-statistics-trigger.el-button.is-text,
.document-statistics-trigger.el-button.is-text:hover,
.document-statistics-trigger.el-button.is-text:focus,
.document-statistics-trigger.el-button.is-text:focus-visible,
.document-statistics-trigger.el-button.is-text:active {
  border: 0 solid transparent;
  background-color: transparent;
  box-shadow: none;
}

.document-statistics-trigger.el-button.is-text:hover,
.document-statistics-trigger.el-button.is-text:focus-visible,
.document-statistics-trigger.el-button.is-text:active {
  background: var(--ui-rest);
  color: var(--ui-ink);
}

.document-statistics-trigger.el-button.is-text:focus-visible {
  outline: 1px solid var(--themeColor);
  outline-offset: 1px;
}

.document-statistics-trigger__label {
  margin-right: 6px;
}

.document-statistics-trigger__value {
  color: inherit;
}

.document-statistics {
  color: var(--editorColor);
}

.document-statistics__section + .document-statistics__section {
  margin-top: 2px;
}

.document-statistics__heading {
  font-size: 14px;
  line-height: 22px;
  font-weight: 600;
  color: var(--ui-ink);
  margin: 0 0 7px;
  white-space: nowrap;
}

.document-statistics__metrics {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
}

.document-statistics__metric {
  width: 100%;
  padding: 0;
  height: 28px;
  justify-content: space-between;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  color: var(--editorColor);
  font-size: 14px;
}

.document-statistics__icon {
  flex: none;
  margin-right: 7px;
  color: var(--editorColor50);
  font-size: 15px;
}

.document-statistics__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.document-statistics__value {
  flex: none;
  margin-left: auto;
  padding-left: 12px;
  font-weight: 600;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.document-statistics__divider {
  border: 0;
  margin: 14px 0;
  height: 0;
}

.document-statistics__file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  white-space: nowrap;
}

.document-statistics__mode-switch {
  margin-left: auto;
  flex: none;
}

.document-statistics__reading-mode {
  background: var(--ui-rest);
  border-radius: 9px;
  padding: 5px 10px;
  margin-inline: -8px;
}

.document-statistics__reading-mode .document-statistics__file-label {
  flex: 1;
  min-width: 0;
  white-space: normal;
}

.document-statistics__reading-mode .document-statistics__icon {
  flex-shrink: 0;
}

.document-statistics__file-row + .document-statistics__file-row {
  margin-top: 10px;
}

.document-statistics__file-info .document-statistics__file-row {
  justify-content: space-between;
  flex-wrap: wrap;
  row-gap: 4px;
}

.document-statistics__file-label {
  flex: none;
  display: inline-flex;
  align-items: center;
  color: var(--editorColor);
  font-size: 14px;
  white-space: nowrap;
}

.document-statistics__file-value {
  flex: none;
  margin-left: auto;
  color: var(--editorColor50);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.document-statistics__file-info .document-statistics__file-value {
  margin-left: 0;
  color: var(--ui-secondary);
}
</style>

<style>
.editor-middle:has(.mu-read-only) .document-statistics-trigger.el-button::before {
  content: '';
  display: block;
  width: 14px;
  height: 14px;
  margin-inline-end: 5px;
  background: currentColor;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='none' stroke='black' stroke-width='1.8'%3E%3Crect x='3.8' y='8.2' width='12.4' height='9' rx='2.4'/%3E%3Cpath d='M6 8V6a4 4 0 0 1 8 0v2M10 11v3'/%3E%3C/svg%3E") center / contain no-repeat;
}
@media (max-width: 685px) {
  .editor-container .title-bar .document-statistics-trigger.el-button { padding-inline: 3px; font-size: 12px; }
  .editor-container .title-bar .document-statistics-trigger__label { margin-right: 3px; }
  .editor-container .title-bar .document-statistics-trigger__value {
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 84px;
  }
}
.document-statistics-popover.el-popover.el-popper {
  border-radius: 15px;
  border: 0;
  padding: 18px 20px;
  box-shadow: var(--ui-shadow);
  max-height: calc(100vh - 68px);
  box-sizing: border-box;
  overflow-y: auto;
  background: var(--floatBgColor);
  color: var(--editorColor);
}
</style>
