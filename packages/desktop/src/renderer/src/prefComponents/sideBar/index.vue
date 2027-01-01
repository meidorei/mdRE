<template>
  <div class="pref-sidebar">
    <h3 class="title">
      {{ t('preferences.title') }}
    </h3>
    <section class="search-wrapper">
      <el-autocomplete
        v-model="state"
        :show-arrow="false"
        clearable
        value-key="preference"
        :debounce="0"
        popper-class="pref-dropdown pref-autocomplete"
        :fetch-suggestions="querySearch"
        :placeholder="t('preferences.search.placeholder')"
        :trigger-on-focus="false"
        :aria-label="t('preferences.search.placeholder')"
        @select="handleSelect"
      >
        <template #prefix>
          <Search
            width="16"
            height="16"
          />
        </template>
        <template #default="{ item }">
          <div class="name">
            {{ item.category }}<span v-if="item.accelerator"> · {{ item.accelerator }}</span>
          </div>
          <span class="addr">{{ item.preference }}</span>
        </template>
      </el-autocomplete>
    </section>
    <section class="category">
      <button
        v-for="c of getCategory()"
        :key="c.name"
        type="button"
        class="item"
        :class="{ active: c.label === currentCategory }"
        :aria-current="c.label === currentCategory ? 'page' : undefined"
        @click="handleCategoryItemClick(c)"
      >
        <component :is="c.icon" />
        <span>{{ c.name }}</span>
      </button>
    </section>
  </div>
</template>
<script setup lang="ts">
import { getCategory, getTranslatedSearchContent, matchesSearch, type SearchEntry } from './config'
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { Search } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import { useKeybindingsStore } from '@/store/keybindings'
import { getKeybindingSearchContent } from './keybindingSearch'
import { openSetting } from '../settingLocation'
import '../common/dropdownAppearance.css'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const currentCategory = computed(() => String(route.name || 'general'))
const state = ref('')
const keybindings = useKeybindingsStore()
const entries = computed(() => [...getTranslatedSearchContent(), ...getKeybindingSearchContent(keybindings.commands)])

const querySearch = (query: string, callback: (results: SearchEntry[]) => void): void => {
  callback(entries.value.filter(entry => matchesSearch(entry, query)))
}
const handleSelect = (item: SearchEntry | undefined): void => {
  if (item) void openSetting(router, item.routeCategory, item.key)
}
const handleCategoryItemClick = (item: { path: string }): void => {
  void router.push({ path: item.path })
}
const onIpcCategoryChange = (_event: unknown, category: unknown): void => {
  if (typeof category !== 'string') return
  const target = getCategory().find(item => item.label === category)
  if (target) void router.push({ path: target.path })
}
onMounted(() => {
  void keybindings.ensureLoaded()
  window.electron.ipcRenderer.on('settings::change-tab', onIpcCategoryChange)
})
onUnmounted(() => {
  window.electron.ipcRenderer.removeAllListeners('settings::change-tab')
})
</script>

<style>
.pref-sidebar {
  -webkit-app-region: drag;
  display: flex;
  flex-direction: column;
  flex: none;
  background: color-mix(in srgb, var(--sideBarBgColor) 76%, var(--editorBgColor));
  width: var(--prefSideBarWidth);
  height: 100vh;
  padding-top: var(--titleBarHeight);
  box-sizing: border-box;
}
.pref-sidebar h3 {
  padding: 0 22px;
}
.pref-sidebar .search-wrapper {
  -webkit-app-region: no-drag;
  margin: 18px 0 16px;
  padding: 0 14px;
}
.pref-sidebar .el-autocomplete {
  width: 100%;

  & .el-input__inner {
    border: none;
    background: transparent;
  }
}
.pref-dropdown.pref-autocomplete .el-autocomplete-suggestion__list {
  & li {
    line-height: normal;
    padding: 8px 12px;
    opacity: 1;

    & .name {
      text-overflow: ellipsis;
      overflow: hidden;
      font-weight: 600;
      color: var(--editorColor80);
    }
    & .addr {
      display: block;
      white-space: normal;
      overflow-wrap: anywhere;
      margin-top: 3px;
      font-size: 13px;
      line-height: 1.45;
      color: var(--editorColor);
    }

    & .highlighted .addr {
      color: var(--editorColor);
    }
  }
}
.pref-sidebar .category {
  padding: 2px 12px;
  -webkit-app-region: no-drag;
  overflow-y: auto;
  & .item {
    border: 0;
    background: transparent;
    text-align: left;
    font-family: inherit;
    width: 100%;
    height: 38px;
    gap: 11px;
    margin-bottom: 3px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 15px;
    color: var(--editorColor);
    box-sizing: border-box;
    display: flex;
    flex-direction: row;
    align-items: center;
    cursor: pointer;
    position: relative;
    user-select: none;
    transition: background-color var(--ui-feedback), color var(--ui-feedback);
  }
}
.pref-sidebar .item > svg {
  width: 17px;
  height: 17px;
  flex-shrink: 0;
  margin-right: 0;
  color: inherit;
}
.pref-sidebar .item:hover {
  background: var(--ui-rest);
}
.pref-sidebar .item.active {
  background: var(--pref-highlight);
  color: var(--pref-heading);
  font-weight: 600;
}
.pref-sidebar .item.active > svg {
  color: var(--ui-focus);
}
.pref-sidebar .item:focus-visible {
  outline: 2px solid var(--sideBarTitleColor);
  outline-offset: -2px;
}
@media (max-width: 720px) {
  .pref-sidebar .search-wrapper {
    padding: 0 10px;
  }
  .pref-sidebar .category {
    padding: 2px 8px;
  }
  .pref-sidebar .item {
    font-size: 14px;
    gap: 8px;
    padding-left: 9px;
  }
  .pref-sidebar h3 {
    padding-inline: 16px;
  }
}
</style>
