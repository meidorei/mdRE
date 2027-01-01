<template>
  <div
    :hidden="!showSearch"
    class="search-bar"
  >
    <button
      type="button"
      class="plain-button left-arrow"
      :aria-label="t('menu.edit.replace')"
      :aria-expanded="type === 'replace'"
      @click="toggleSearchType"
    >
      <el-icon
        :size="14"
        :class="{ 'arrow-right': type === 'search' }"
      >
        <ArrowDown />
      </el-icon>
    </button>
    <div class="right-controls">
      <section class="search">
        <div
          class="input-wrapper input-focus-border"
          :class="{ error: !!searchErrorMsg }"
        >
          <input
            ref="search"
            v-model="searchValue"
            type="text"
            :placeholder="t('search.searchPlaceholder')"
            @keydown="handleSearchKey"
          >
          <div class="controls">
            <span class="search-result">{{ highlightIndex + 1 }} /
              {{ highlightCount }}
            </span>
            <icon-tooltip :content="t('search.caseSensitive')">
              <button
                type="button"
                class="plain-button is-case-sensitive"
                :class="{ active: isCaseSensitive }"
                :aria-label="t('search.caseSensitive')"
                :aria-pressed="isCaseSensitive"
                @click="toggleCtrl('isCaseSensitive')"
              >
                <FindCaseIcon aria-hidden="true" />
              </button>
            </icon-tooltip>
            <icon-tooltip :content="t('search.wholeWord')">
              <button
                type="button"
                class="plain-button is-whole-word"
                :class="{ active: isWholeWord }"
                :aria-label="t('search.wholeWord')"
                :aria-pressed="isWholeWord"
                @click="toggleCtrl('isWholeWord')"
              >
                <FindWordIcon aria-hidden="true" />
              </button>
            </icon-tooltip>
            <icon-tooltip :content="t('search.useRegex')">
              <button
                type="button"
                class="plain-button is-regex"
                :class="{ active: isRegexp }"
                :aria-label="t('search.useRegex')"
                :aria-pressed="isRegexp"
                @click="toggleCtrl('isRegexp')"
              >
                <FindRegexIcon aria-hidden="true" />
              </button>
            </icon-tooltip>
          </div>
          <div
            v-if="searchErrorMsg"
            class="error-msg"
          >
            {{ searchErrorMsg }}
          </div>
        </div>
        <div class="button-group">
          <icon-tooltip :content="t('menu.edit.findPrevious')">
            <button
              type="button"
              class="button right"
              :aria-label="t('menu.edit.findPrevious')"
              :disabled="!canNavigate"
              @click="find('previous')"
            >
              <el-icon :size="14">
                <ArrowUp />
              </el-icon>
            </button>
          </icon-tooltip>
          <icon-tooltip :content="t('menu.edit.findNext')">
            <button
              type="button"
              class="button"
              :aria-label="t('menu.edit.findNext')"
              :disabled="!canNavigate"
              @click="find('next')"
            >
              <el-icon :size="14">
                <ArrowDown />
              </el-icon>
            </button>
          </icon-tooltip>
        </div>
      </section>
      <section
        v-if="type === 'replace'"
        class="replace"
      >
        <div class="input-wrapper replace-input input-focus-border">
          <input
            ref="replacement"
            v-model="replaceValue"
            type="text"
            :placeholder="t('search.replacementPlaceholder')"
            @keydown="handleReplaceKey"
          >
        </div>
        <div class="button-group">
          <icon-tooltip :content="t('search.replaceAll')">
            <button
              type="button"
              class="button right"
              :aria-label="t('search.replaceAll')"
              :disabled="!canNavigate"
              @click="replace(false)"
            >
              <el-icon :size="14">
                <RefreshRight />
              </el-icon>
            </button>
          </icon-tooltip>
          <icon-tooltip :content="t('search.replaceSingle')">
            <button
              type="button"
              class="button"
              :aria-label="t('search.replaceSingle')"
              :disabled="!canNavigate"
              @click="replace(true)"
            >
              <el-icon :size="14">
                <Switch />
              </el-icon>
            </button>
          </icon-tooltip>
        </div>
      </section>
    </div>
    <icon-tooltip :content="`${t('dialog.close')} (Escape)`">
      <button
        type="button"
        class="plain-button close-search"
        :aria-label="`${t('dialog.close')} (Escape)`"
        aria-keyshortcuts="Escape"
        @click="hideSearch"
      >
        <el-icon :size="14">
          <Close />
        </el-icon>
      </button>
    </icon-tooltip>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import bus from '../../bus'
import FindCaseIcon from '@/assets/icons/searchIcons/iconCase.svg'
import FindWordIcon from '@/assets/icons/searchIcons/iconWord.svg'
import FindRegexIcon from '@/assets/icons/searchIcons/iconRegex.svg'
import { useEditorStore } from '@/store/editor'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import debounce from 'lodash/debounce'
import escapeRegExp from 'lodash/escapeRegExp'
import { ArrowDown, ArrowUp, Close, RefreshRight, Switch } from '@element-plus/icons-vue'
import IconTooltip from '@/components/iconTooltip/index.vue'

const { t } = useI18n()

const editorStore = useEditorStore()

const showSearch = ref(false)
const isCaseSensitive = ref(false)
const isWholeWord = ref(false)
const isRegexp = ref(false)
const type = ref<'search' | 'replace'>('search')
const searchValue = ref('')
const replaceValue = ref('')
const searchErrorMsg = ref('')
const search = ref<HTMLInputElement | null>(null)
const replacement = ref<HTMLInputElement | null>(null)
let prefilling = false

const { currentFile } = storeToRefs(editorStore)
watch(
  () => currentFile.value?.readOnly,
  (value) => {
    if (value) hideSearch()
  }
)
const searchMatches = computed(() => currentFile.value?.searchMatches)
const singleLineSelection = computed(() => {
  const selected = searchMatches.value?.selectedText
  return selected && !selected.includes('\n') ? selected : ''
})

watch(searchValue, () => {
  if (!showSearch.value || prefilling) return
  debouncedSearchFn()
}, { flush: 'sync' })

const prefillFromSelection = () => {
  if (document.activeElement?.closest('.search-bar')) return
  const selected = singleLineSelection.value
  if (!selected) return
  prefilling = true
  searchValue.value = isRegexp.value ? escapeRegExp(selected) : selected
  prefilling = false
}

const refreshSearch = () => {
  debouncedSearchFn.cancel()
  nextTick(() => {
    if (!currentFile.value) return
    bus.emit('search-visibility', showSearch.value)
    searchFn(false)
  })
}

const highlightIndex = computed(() => {
  return searchMatches.value ? searchMatches.value.index : -1
})

const highlightCount = computed(() => {
  return searchMatches.value ? searchMatches.value.matches.length : 0
})
const canNavigate = computed(() => !searchErrorMsg.value && highlightCount.value > 0)

onMounted(() => {
  bus.on('find', listenFind)
  bus.on('replace', listenReplace)
  bus.on('findNext', listenFindNext)
  bus.on('findPrev', listenFindPrev)
  bus.on('file-loaded', refreshSearch)
  bus.on('file-changed', refreshSearch)
  document.addEventListener('keyup', docKeyup)
  bus.on('search-blur', blurSearch)
})

onBeforeUnmount(() => {
  bus.off('find', listenFind)
  bus.off('replace', listenReplace)
  bus.off('findNext', listenFindNext)
  bus.off('findPrev', listenFindPrev)
  bus.off('file-loaded', refreshSearch)
  bus.off('file-changed', refreshSearch)
  debouncedSearchFn.cancel()
  document.removeEventListener('keyup', docKeyup)
  bus.off('search-blur', blurSearch)
})

const toggleCtrl = (ctrl: 'isCaseSensitive' | 'isWholeWord' | 'isRegexp') => {
  debouncedSearchFn.cancel()
  switch (ctrl) {
    case 'isCaseSensitive':
      isCaseSensitive.value = !isCaseSensitive.value
      break
    case 'isWholeWord':
      isWholeWord.value = !isWholeWord.value
      break
    case 'isRegexp':
      isRegexp.value = !isRegexp.value
      break
  }
  searchFn()
}

const openSearch = (mode: 'search' | 'replace') => {
  type.value = mode
  showSearch.value = true
  bus.emit('search-visibility', true)
  searchFn(false)
}

const listenFind = () => {
  if (currentFile.value?.readOnly) return
  debouncedSearchFn.flush()
  debouncedSearchFn.cancel()
  prefillFromSelection()
  openSearch(showSearch.value ? type.value : 'search')
  nextTick(() => {
    search.value?.focus()
    // Select the existing term so re-opening Find types over it instead of
    // appending to the previous query (#3458).
    search.value?.select()
  })
}

const listenReplace = () => {
  if (currentFile.value?.readOnly) return
  debouncedSearchFn.flush()
  debouncedSearchFn.cancel()
  const focusReplacement = document.activeElement === search.value || !!singleLineSelection.value
  prefillFromSelection()
  openSearch('replace')
  nextTick(() => {
    const input = focusReplacement ? replacement.value : search.value
    input?.focus()
    input?.select()
  })
}

const navigate = (action: 'previous' | 'next') => {
  if (currentFile.value?.readOnly) return
  if (!showSearch.value) {
    openSearch('search')
  }
  if (!searchValue.value) {
    nextTick(() => search.value?.focus())
    return
  }
  find(action)
}

const listenFindNext = () => navigate('next')
const listenFindPrev = () => navigate('previous')

const docKeyup = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && !event.isComposing && showSearch.value) {
    hideSearch()
  }
}

const blurSearch = () => hideSearch()

const hideSearch = () => {
  if (!showSearch.value) return
  debouncedSearchFn.flush()
  debouncedSearchFn.cancel()
  searchFn(false)
  showSearch.value = false
  bus.emit('search-visibility', false)
}

const toggleSearchType = () => {
  if (currentFile.value?.readOnly) return
  debouncedSearchFn.flush()
  type.value = type.value === 'search' ? 'replace' : 'search'
}

const find = (action: 'previous' | 'next') => {
  debouncedSearchFn.flush()
  if (!searchValue.value || searchErrorMsg.value) return
  bus.emit('find-action', action)
}

const focusEditorFromInput = (event: KeyboardEvent) => {
  if (event.key === 'ArrowDown' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault()
    bus.emit('search-focus-editor')
  }
}

const handleSearchKey = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && event.altKey && !event.shiftKey) {
    event.preventDefault()
    replace(false)
  } else if (event.key === 'Tab' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && type.value === 'replace') {
    event.preventDefault()
    replacement.value?.focus()
  } else if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault()
    find(event.shiftKey ? 'previous' : 'next')
  } else {
    focusEditorFromInput(event)
  }
}

const handleReplaceKey = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && event.altKey && !event.shiftKey) {
    event.preventDefault()
    replace(false)
  } else if (event.key === 'Tab' && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault()
    search.value?.focus()
  } else if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey) {
    event.preventDefault()
    replace(!event.metaKey)
  } else {
    focusEditorFromInput(event)
  }
}

const getSearchOptions = () => ({
  isCaseSensitive: isCaseSensitive.value,
  isWholeWord: isWholeWord.value,
  isRegexp: isRegexp.value
})

const searchFn = (selectHighlight = true) => {
  searchErrorMsg.value = ''
  if (isRegexp.value) {
    try {
      const pattern = new RegExp(searchValue.value)
      if (searchValue.value && pattern.test('')) {
        searchErrorMsg.value = t('search.regexMatchEmpty', { pattern: searchValue.value })
      }
    } catch {
      searchErrorMsg.value = t('search.invalidRegex', { pattern: searchValue.value })
    }
  }
  if (searchErrorMsg.value) {
    bus.emit('searchValue', { value: '', opt: { selectHighlight: false } })
    return
  }

  bus.emit('searchValue', {
    value: searchValue.value,
    opt: {
      selectHighlight,
      ...getSearchOptions()
    }
  })
}

const debouncedSearchFn = debounce(() => searchFn(), 150)

const replace = (isSingle = true) => {
  debouncedSearchFn.flush()
  if (!canNavigate.value) return
  bus.emit('replaceValue', {
    value: replaceValue.value,
    opt: {
      isSingle,
      ...getSearchOptions()
    }
  })
}
</script>

<style scoped>
.search-bar {
  position: absolute;
  z-index: 999;
  background: var(--floatBgColor);
  width: min(456px, 100% - 24px);
  max-width: 100%;
  box-sizing: border-box;
  padding: 8px;
  top: 9px;
  right: 12px;
  border-radius: 12px;
  box-shadow: var(--ui-shadow);
  color: var(--editorColor);
}
.search-bar:not([hidden]) { display: flex; }
.search-bar button:disabled {
  opacity: 0.4;
  cursor: default;
}
.search-bar .right-controls {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.search-bar :is(.search, .replace) {
  display: flex;
  min-height: 32px;
  gap: 4px;
  align-items: center;
}
.search-bar :is(.left-arrow, .button, .close-search) {
  height: 32px;
  flex: 0 0 28px;
  align-self: flex-start;
  margin: 0;
  padding: 0;
  border-radius: 7px;
  color: var(--editorColor);
  display: grid;
  place-items: center;
}
.search-bar .left-arrow { margin-right: 3px; }
.search-bar .button-group { display: flex; align-items: center; }
.search-bar .left-arrow svg { height: 12px; width: 12px; }
.search-bar .left-arrow .el-icon { transition: transform var(--ui-feedback); }
.search-bar .left-arrow .arrow-right { transform: rotate(-90deg); }
.search-bar .button { box-sizing: border-box; cursor: pointer; }
.search-bar .button:active { opacity: 0.5; }
.search-bar .button-group > button.button {
  border: none;
  background: transparent;
  box-shadow: none;
  border-radius: 6px;
  margin: 0;
}
.search-bar .button-group > button.button:enabled:hover {
  background: var(--ui-rest);
  color: var(--ui-ink);
}
.search-bar .input-wrapper {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 32px;
  box-sizing: border-box;
  border: 1px solid transparent;
  background: var(--ui-rest);
  border-radius: 7px;
  align-items: center;
  flex-wrap: wrap;
}
.input-wrapper input {
  flex: 1;
  width: 0;
  min-width: 32px;
  padding: 0 8px;
  height: 30px;
  outline: none;
  border: none;
  box-sizing: border-box;
  font-size: 14px;
  color: var(--editorColor);
  background: transparent;
}
.search-bar .input-wrapper .controls {
  display: flex;
  align-items: center;
  font-size: 12px;
  margin-right: 3px;
  height: 26px;
  flex: 0 0 auto;
}
.search-bar .input-wrapper .controls .search-result {
  color: var(--ui-secondary);
  font-variant-numeric: tabular-nums;
  margin-right: 5px;
  white-space: nowrap;
  line-height: 20px;
  padding-inline-start: 3px;
}
.controls button {
  width: 24px;
  height: 24px;
}
.controls button > svg {
  width: 16px;
  height: 16px;
  fill: var(--sideBarIconColor);
}
.controls button:hover > svg { fill: var(--highlightThemeColor); }
.search-bar .input-wrapper.error { border-color: var(--notificationErrorBg); }
.search-bar .input-wrapper .error-msg {
  box-sizing: border-box;
  line-height: 1.4;
  width: 100%;
  flex: 0 0 100%;
  padding: 5px 8px;
  max-height: 76px;
  overflow: auto;
  overflow-wrap: anywhere;
  font-size: 13px;
  border-radius: 0 0 6px 6px;
  background: color-mix(in srgb, var(--notificationErrorBg) 11%, var(--floatBgColor));
  color: var(--ui-ink);
}
@container (max-width: 370px) {
  .search-bar {
    width: calc(100% - 12px);
    right: 6px;
    padding: 6px;
  }
  .search-bar .input-wrapper input { flex-basis: 100%; }
  .search-bar .input-wrapper .controls {
    margin-left: auto;
    padding: 0 2px 3px;
  }
  .search-bar .search-result { overflow: hidden; max-width: 20cqw; }
  .search-bar :is(.left-arrow, .button, .close-search) { width: 24px; flex-basis: 24px; }
}
</style>
