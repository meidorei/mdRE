<template>
  <div class="command-palette">
    <el-dialog
      v-model="showCommandPalette"
      :show-close="false"
      :modal="true"
      custom-class="ag-dialog-table"
      width="min(560px, calc(100vw - 48px))"
      @close="handleDialogClose"
    >
      <template #header>
        <div class="search-wrapper">
          <div class="input-wrapper input-focus-border">
            <input
              ref="searchInput"
              v-model="query"
              type="text"
              class="search"
              :placeholder="placeholderText"
              @keydown="handleKeydown"
              @keyup.enter="handleEnter"
            >
          </div>
          <loading v-if="pendingSearch && !availableCommands.length" />
          <transition
            v-else
            name="fade"
          >
            <ul
              v-if="availableCommands.length"
              class="commands"
            >
              <template
                v-for="(item, index) of availableCommands"
                :key="index"
              >
                <li
                  v-if="showGroupHeader(index)"
                  class="group-header"
                  role="presentation"
                >
                  {{ item.group }}
                </li>
                <li
                  :ref="
                    (el) => {
                      if (el) commandItems[index] = el as HTMLElement
                    }
                  "
                  class="command-item"
                  :class="{ active: index === selectedCommandIndex, disabled: !canRun(item.id) }"
                  :aria-disabled="!canRun(item.id)"
                  @click="search(item.id, $event)"
                >
                  <span
                    class="title"
                    :title="item.title"
                  >{{ item.description
                  }}{{ !canRun(item.id) ? ` · ${t('readingMode.unavailable')}` : '' }}<span
                    v-if="commandDetail(item)"
                    class="detail"
                  >{{ commandDetail(item) }}</span></span>
                  <span class="right">
                    <button
                      v-if="item.removable"
                      class="remove"
                      type="button"
                      :title="t('commandPalette.removeFromRecent')"
                      @mousedown.prevent
                      @click.stop="removeCommand(item)"
                    >×</button>
                    <span class="shortcut">
                      <span
                        v-for="(accelerator, idx) of item.shortcut"
                        :key="idx"
                        class="shortcut"
                      >
                        <kbd>{{ accelerator }}</kbd>
                      </span>
                    </span>
                  </span>
                </li>
              </template>
            </ul>
            <div
              v-else
              class="no-results"
              role="status"
            >
              {{ noResultsText }}
            </div>
          </transition>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { isReadingCommandAllowed } from 'common/commands/readingMode'
import { themeModeKey } from 'common/theme'
import { PANDOC_EXPORT_FORMATS } from '@shared/pandocFormats'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'
import { useEditorStore } from '@/store/editor'
import { ref, shallowRef, onMounted, onBeforeUnmount, nextTick, onBeforeUpdate, computed, watch } from 'vue'
import { useCommandCenterStore } from '@/store/commandCenter'
import { rememberThemeClick } from '@/util/themeTransition'
import log from 'electron-log'
import bus from '../../bus'
import loading from '../loading/index.vue'
import { useI18n } from 'vue-i18n'

// Loose typing for command descriptors — they originate from heterogeneous
// sources (static, runtime, quickOpen search results) and have legacy duck-
// typed shapes we don't want to rewrite as part of the @ts-nocheck removal.
interface CommandItem {
  id: string
  description?: string
  title?: string
  detail?: string
  group?: string
  removable?: boolean
  shortcut?: string[]
  execute?: () => void
  run?: () => Promise<void>
  searchLocal?: (q: string) => CommandItem[]
  search?: (q: string, local?: CommandItem[]) => Promise<CommandItem[]>
  unload?: () => void
  subcommands?: CommandItem[]
  subcommandSelectedIndex?: number
  executeSubcommand?: (commandId: string, value?: unknown) => void
  removeItem?: (commandId: string) => void
  noResultsText?: string
  placeholder?: string
  value?: unknown
  [key: string]: unknown
}

const searchInput = ref<HTMLInputElement | null>(null)
let commandItems: HTMLElement[] = []

const { t } = useI18n()
const currentCommand = ref<CommandItem | null>(null)
const defaultPlaceholderText = computed(() => {
  try {
    return t('commandPalette.placeholder')
  } catch {
    console.warn('i18n not ready, using fallback placeholder')
    return 'Search commands...'
  }
})

const showCommandPalette = ref(false)
const placeholderText = ref('')
const query = ref('')
const selectedCommandIndex = ref(-1)
const availableCommands = ref<CommandItem[]>([])
const pendingSearch = shallowRef<Promise<CommandItem[]> | null>(null)
let requestedQuery = ''
let composingKeydown = false

const commandCenterStore = useCommandCenterStore()
const editorStore = useEditorStore()
const preferences = usePreferencesStore()
const commandDetail = (item: CommandItem): string | undefined => {
  if (preferences.followSystemTheme && currentCommand.value?.id === 'window.change-theme') {
    return t(`preferences.theme.${themeModeKey(item.value)}`)
  }
  return item.detail
}
const canRun = (id: string) => !editorStore.currentFile?.readOnly || isReadingCommandAllowed(id)

const noResultsText = computed(() =>
  query.value.trim()
    ? t('commandPalette.noResults')
    : (currentCommand.value?.noResultsText ?? t('commandPalette.noResults'))
)

const showGroupHeader = (index: number): boolean => {
  const item = availableCommands.value[index]
  if (!item?.group) return false
  return index === 0 || availableCommands.value[index - 1]?.group !== item.group
}

// A workspace batch or removal can shift the same file to a new row.
const replaceResults = (items: CommandItem[], fallbackIndex: number): void => {
  const selected = availableCommands.value[selectedCommandIndex.value]?.id
  const index = selected === undefined ? -1 : items.findIndex(item => item.id === selected)
  availableCommands.value = items
  selectedCommandIndex.value = index >= 0 ? index : Math.min(fallbackIndex, items.length - 1)
}

const removeCommand = (item: CommandItem) => {
  const cmd = currentCommand.value
  if (!cmd?.removeItem) return
  cmd.removeItem(item.id)
  replaceResults(availableCommands.value.filter(command => command.id !== item.id), selectedCommandIndex.value)
  nextTick(() => searchInput.value?.focus())
}

onBeforeUpdate(() => {
  commandItems = []
})

const handleShow = (command?: unknown) => {
  const next = ((command as CommandItem | undefined) ??
    (commandCenterStore.rootCommand as unknown as CommandItem)) as CommandItem
  pendingSearch.value = null
  requestedQuery = ''
  composingKeydown = false
  currentCommand.value = next
  const runPromise = next.run ? next.run() : Promise.resolve()
  runPromise
    .then(() => {
      const cmd = currentCommand.value
      if (!cmd) return
      availableCommands.value = cmd.subcommands ?? []
      selectedCommandIndex.value = cmd.subcommandSelectedIndex ?? -1
      placeholderText.value = cmd.placeholder || defaultPlaceholderText.value
      query.value = ''
      showCommandPalette.value = true
      bus.emit('editor-blur')
      nextTick(() => {
        const items = commandItems
        const selIndex = selectedCommandIndex.value
        if (items && items.length > 0 && selIndex >= 0 && items[selIndex]) {
          items[selIndex].scrollIntoView({ block: 'end' })
        }

        if (searchInput.value) {
          setTimeout(() => {
            searchInput.value?.focus()
          }, 50)
        }
      })
    })
    .catch((error: unknown) => {
      // Allow to throw new Error(null) to indicate an invalid state.
      const err = error as { message?: string } | null | undefined
      if (err && err.message) {
        log.error('Unable to initialize command:', err)
      }
    })
}

const handleDialogClose = () => {
  pendingSearch.value = null
  selectedCommandIndex.value = -1
  query.value = ''
  availableCommands.value = []
  if (currentCommand.value?.unload) {
    currentCommand.value.unload()
  }
  currentCommand.value = null
}

const isComposing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229

const handleKeydown = (event: KeyboardEvent) => {
  composingKeydown = isComposing(event)
  if (composingKeydown) return
  const items = commandItems
  switch (event.key) {
    case 'ArrowUp': {
      event.preventDefault()
      event.stopPropagation()
      if (selectedCommandIndex.value <= 0) {
        selectedCommandIndex.value = availableCommands.value.length - 1
      } else {
        selectedCommandIndex.value--
      }

      if (items && items.length > 0 && items[selectedCommandIndex.value]) {
        items[selectedCommandIndex.value].scrollIntoView({ block: 'end' })
      }
      break
    }
    case 'ArrowDown': {
      event.preventDefault()
      event.stopPropagation()
      if (selectedCommandIndex.value + 1 >= availableCommands.value.length) {
        selectedCommandIndex.value = 0
      } else {
        selectedCommandIndex.value++
      }

      if (items && items.length > 0 && items[selectedCommandIndex.value]) {
        items[selectedCommandIndex.value].scrollIntoView({ block: 'end' })
      }
      break
    }
  }
}

const handleEnter = (event: KeyboardEvent) => {
  // The IME can finish composition between the two halves of the same key.
  if (composingKeydown || isComposing(event)) return
  search()
}

const search = (commandId: string | null = null, event?: MouseEvent) => {
  if (query.value.trim() !== requestedQuery) {
    updateCommands()
    return
  }
  if (pendingSearch.value && !availableCommands.value.length) return

  if (commandId) {
    executeCommand(commandId, event)
    return
  } else if (
    selectedCommandIndex.value >= 0 &&
    selectedCommandIndex.value < availableCommands.value.length
  ) {
    const item = availableCommands.value[selectedCommandIndex.value]
    if (item) {
      executeCommand(item.id)
    }
    return
  }

  updateCommands()
}

// v-model commits text after composition and also covers paste and drop.
watch(query, value => {
  if (showCommandPalette.value && value.trim() !== requestedQuery) updateCommands()
})

watch(() => useProjectStore().roots.map(root => `${root.key}:${root.status}`).join('|'), () => {
  if (currentCommand.value?.id === 'file.quick-open') updateCommands()
})

const updateCommands = () => {
  const queryString = query.value.trim()
  const cmd = currentCommand.value
  if (!cmd) return
  requestedQuery = queryString

  // Current local matches can be opened while the workspace search is pending.
  if (cmd.search) {
    const local = cmd.searchLocal?.(queryString)
    availableCommands.value = local ?? []
    selectedCommandIndex.value = availableCommands.value.length ? 0 : -1
    const request = cmd.search(queryString, local)
    pendingSearch.value = request
    request
      .then((result) => {
        if (pendingSearch.value !== request) return
        pendingSearch.value = null
        replaceResults(result, 0)
      })
      .catch((error: unknown) => {
        if (pendingSearch.value !== request) return
        pendingSearch.value = null
        const err = error as { message?: string } | null | undefined
        if (err?.message) log.error(err)
      })
    return
  }

  const entries = cmd.subcommands ?? []
  const choices = cmd.id === 'file.export-file' && preferences.showPandocConvert
    ? [...entries, ...PANDOC_EXPORT_FORMATS.map(({ id, label }) => ({
      id: 'file.export-file-' + id,
      description: label,
      execute: () => editorStore.EXPORT_PANDOC(id)
    }))]
    : entries
  if (!queryString) {
    availableCommands.value = choices
  } else {
    availableCommands.value = choices.filter((c) =>
      (c.description ?? '').toLowerCase().includes(queryString.toLowerCase())
    )
  }
  selectedCommandIndex.value = availableCommands.value.length ? 0 : -1
}

const executeCommand = (commandId: string, event?: MouseEvent) => {
  if (!canRun(commandId) || !canRun(currentCommand.value?.id ?? '')) return
  const command = availableCommands.value.find((c) => c.id === commandId)
  if (!command) {
    log.error(`Command not found: ${commandId}`)
    return
  }

  const cmd = currentCommand.value
  if (!cmd) return
  const { executeSubcommand } = cmd
  if (executeSubcommand) {
    if (cmd.id === 'window.change-theme' && !preferences.followSystemTheme && event && typeof command.value === 'string') {
      rememberThemeClick(command.value, event)
    }
    showCommandPalette.value = false
    executeSubcommand(commandId, command.value)
  } else {
    const { execute, subcommands, run } = command

    // Allow to load static commands without reloading command palette.
    if (execute === undefined && run === undefined && subcommands) {
      currentCommand.value = command
      selectedCommandIndex.value = -1
      query.value = ''
      updateCommands()
    } else {
      showCommandPalette.value = false
      execute?.()
    }
  }
}

const handleLanguageChanged = () => {
  if (showCommandPalette.value && currentCommand.value) {
    const cmd = currentCommand.value
    cmd.run?.().then(() => {
      if (currentCommand.value !== cmd) return
      availableCommands.value = cmd.subcommands ?? []
      updateCommands()
    })
  }
}

onMounted(() => {
  bus.on('show-command-palette', handleShow)

  bus.on('language-changed', handleLanguageChanged)
})

onBeforeUnmount(() => {
  bus.off('show-command-palette', handleShow)
  bus.off('language-changed', handleLanguageChanged)
})
</script>

<style scoped>
::-webkit-scrollbar {
  display: none;
}

.search-wrapper {
  display: flex;
  flex-direction: column;
  align-items: center;
  box-sizing: border-box;
  color: var(--editorColor);
  width: 100%;
  border: 0;
  border-radius: 16px;
  overflow: hidden;
  padding: 12px;
  background: var(--floatBgColor);
  box-shadow: var(--ui-shadow);
}
.input-wrapper {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  color: var(--ui-secondary);
  border-radius: 9px;
  border: 0;
  padding-inline: 14px;
  background: var(--ui-rest);
  transition: box-shadow var(--ui-feedback), color var(--ui-feedback);
}
.input-wrapper::before {
  content: '';
  height: 18px;
  width: 18px;
  flex: none;
  background: currentColor;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='10.2' cy='10.2' r='7.3'/%3E%3Cpath d='m16 16 5 5'/%3E%3C/svg%3E") center / contain no-repeat;
}
.input-wrapper:focus-within {
  color: var(--ui-focus);
  box-shadow: inset 0 0 0 1px var(--ui-focus), 0 0 0 2px var(--ui-selected);
}
input.search {
  background: transparent;
  outline: none;
  border: none;
  color: var(--ui-ink);
  padding: 0;
  height: 42px;
  font-size: 15px;
  margin: 0;
  flex: 1;
  min-width: 0;
}
.cpt-loading {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 50px;
  padding: 0;
  margin: 8px 0 0 0;
  box-sizing: border-box;
}
ul.commands {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: min(370px, 78vh - 80px);
  padding: 0;
  margin: 8px 0 0 0;
  box-sizing: border-box;
  list-style: none;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.no-results {
  padding: 26px 12px 18px;
  text-align: center;
  font-size: 13px;
  color: var(--ui-secondary);
}
.command-item {
  display: flex;
  align-items: center;
  cursor: pointer;
  flex: none;
  box-sizing: border-box;
  padding: 0 12px;
  font-size: 14px;
  border-radius: 8px;
  height: 37px;
  line-height: 37px;
  gap: 14px;
  color: var(--editorColor);
}
.command-item:not(.active):hover {
  background: var(--ui-rest);
}
/* Enter follows the keyboard selection, even while the pointer is on another row. */
.command-item.active {
  background: var(--ui-active);
  color: var(--ui-ink);
}
.command-item.disabled.active { background: var(--ui-selected); }
.command-item.disabled .title { color: var(--ui-secondary); }
.command-item.active > .title { font-weight: 600; }
.command-item.active:not(.disabled)::after {
  content: '';
  background: currentColor;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='none' stroke='black' stroke-linejoin='round' stroke-linecap='round' stroke-width='1.7'%3E%3Cpath d='M16 4v6a2 2 0 0 1-2 2H3m4-4-4 4 4 4'/%3E%3C/svg%3E") center / contain no-repeat;
  flex: 0 0 16px;
  height: 16px;
}
.group-header {
  flex-shrink: 0;
  height: 24px;
  padding: 6px 12px 3px;
  line-height: 24px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-secondary);
}
ul.commands li span {
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
ul.commands li span.detail {
  margin-left: 8px;
  font-size: 13px;
  font-weight: 400;
  color: var(--ui-secondary);
}
ul.commands li span.right {
  margin-left: auto;
  flex: none;
  display: flex;
  align-items: center;
}
ul.commands li button.remove {
  border-radius: 5px;
  padding: 0 6px;
  font-size: 16px;
  line-height: 1;
  color: inherit;
  background: transparent;
  border: none;
  cursor: pointer;
  opacity: 0;
}
ul.commands li:hover button.remove,
ul.commands li.active button.remove {
  opacity: 0.7;
}
ul.commands li button.remove:hover { background: var(--ui-rest); }
ul.commands li button.remove:focus-visible { opacity: 1; }
ul.commands li span.shortcut {
  font-size: 12px;
  line-height: 20px;
}
ul.commands li span.shortcut > kbd {
  display: inline-block;
  margin-left: 4px;
  min-width: 10px;
  text-align: center;
  font-family: inherit;
  border: none;
  border-radius: 5px;
  background: var(--ui-rest);
  box-shadow: var(--ui-key-shadow);
  color: var(--editorColor);
  font-size: 12px;
  line-height: 19px;
  padding: 1px 6px;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity var(--ui-feedback);
}
.fade-enter-from, .fade-leave-to {
  opacity: 0;
}
</style>
<style>
.command-palette .cpt-loading .loader {
  margin-top: 20px;
}

.command-palette .el-dialog,
.command-palette .el-dialog.ag-dialog-table {
  margin: clamp(42px, 14vh, 132px) auto 0;
  padding: 0;
  box-shadow: none;
  border: none;
  background: transparent;
}
.command-palette .el-dialog__header {
  margin: 0;
  padding: 0;
}
.command-palette .el-dialog__body {
  display: none;
}
</style>
