<template>
  <div
    class="pref-container"
    :class="{ 'is-mac': isMac }"
  >
    <title-bar v-if="showCustomTitleBar" />
    <side-bar />
    <div
      class="pref-content"
      :class="{ frameless: titleBarStyle === 'custom' || isMac }"
    >
      <div
        v-if="!showCustomTitleBar"
        class="title-bar"
      />
      <router-view class="pref-setting" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, nextTick } from 'vue'
import { usePreferencesStore } from '@/store/preferences'
import { storeToRefs } from 'pinia'
import TitleBar from '@/prefComponents/common/titlebar.vue'
import SideBar from '@/prefComponents/sideBar/index.vue'
import { addThemeStyle } from '@/util/theme'
import { useThemeTransition } from '@/util/themeTransition'
import { useSettingLocation } from '@/prefComponents/settingLocation'
import { DEFAULT_STYLE } from '@/config'
import { isMac } from '@/util'

useSettingLocation()
const preferencesStore = usePreferencesStore()

const { theme, titleBarStyle } = storeToRefs(preferencesStore)

const showCustomTitleBar = computed(() => !isMac && titleBarStyle.value === 'custom')

useThemeTransition(theme)

onMounted(() => {
  nextTick(() => {
    const state = window.marktext?.initialState ?? DEFAULT_STYLE
    addThemeStyle(state.theme ?? DEFAULT_STYLE.theme)

    preferencesStore.ASK_FOR_USER_PREFERENCE()
  })
})
</script>

<style>
.pref-container {
  --pref-text-muted: color-mix(in srgb, var(--editorColor) 84%, transparent);
  --pref-inset: clamp(20px, 4vw, 42px);
  --pref-control-fill: color-mix(in srgb, var(--editorColor) 6%, transparent);
  --pref-highlight: color-mix(in srgb, var(--sideBarTitleColor) 8%, transparent);
  --prefSideBarWidth: clamp(172px, 23vw, 220px);
  --pref-heading: color-mix(in srgb, var(--sideBarTitleColor) 67%, var(--editorColor));

  width: 100vw;
  height: 100vh;
  max-width: 100vw;
  max-height: 100vh;
  position: fixed;
  top: 0;
  left: 0;
  display: flex;
  background: var(--editorBgColor);

  & h1,
  & h2,
  & h3,
  & h4,
  & h5,
  & h6 {
    color: var(--editorColor);
    font-weight: 500;
    line-height: 1.4;
  }

  & h5 {
    font-size: 15px;
  }

  & h6 {
    font-size: 15px;
  }

  & .pref-setting .notes {
    display: block;
    margin: 2px 0 0;
    font-size: 13px;
    line-height: 1.55;
    color: var(--pref-text-muted);
    /* A Windows path is one unbreakable token, so without this it widens `.pref-content`. */
    overflow-wrap: anywhere;
  }

  & .pref-content {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    max-width: calc(100vw - var(--prefSideBarWidth));
    & .title-bar {
      width: 100%;
      height: var(--titleBarHeight);
      position: fixed;
      top: 0;
      right: 0;
      -webkit-app-region: drag;
    }
    & .pref-setting {
      container-type: inline-size;
      padding: var(--titleBarHeight) var(--pref-inset) 32px;
      overflow-anchor: none;
      flex: 1;
      height: calc(100vh - var(--titleBarHeight));
      overflow: auto;
    }
    & span,
    & div,
    & h1,
    & h2,
    & h3,
    & h4,
    & h5,
    & h6 {
      user-select: none;
    }
  }
  & .pref-content.frameless .pref-setting {
    /* Move the scrollbar below the titlebar */
    margin-top: var(--titleBarHeight);
    padding-top: 0;
  }
}

.pref-container .pref-sidebar h3,
.pref-container .pref-setting > h4 {
  font-size: 20px;
  font-weight: 600;
  color: var(--pref-heading);
  line-height: 28px;
  margin: 0;
  text-align: left;
}

.pref-container .pref-setting .pref-compound-head h6.title,
.pref-container .pref-setting .shortcut-group h5 {
  margin: 0 0 10px;
  padding: 0;
  color: var(--pref-heading);
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
}

.pref-container .pref-sidebar .el-input__wrapper,
.pref-container .pref-setting .el-select__wrapper,
.pref-container .pref-setting .el-input__wrapper,
.theme-picker.el-dialog .el-input__wrapper,
.theme-picker.el-dialog .el-select__wrapper {
  border-radius: 8px;
  background-color: var(--pref-control-fill);
  box-shadow: none;
  color: var(--editorColor);
}
.pref-container .pref-sidebar .el-input__wrapper {
  background-color: var(--editorBgColor);
  box-shadow: inset 0 0 0 1px var(--floatBorderColor);
}
.pref-container .pref-sidebar .el-input__wrapper .el-input__prefix,
.pref-container .pref-sidebar .el-input__inner::placeholder,
.pref-container .pref-setting .el-select__caret,
.theme-picker.el-dialog input::placeholder,
.theme-picker.el-dialog .el-select__caret {
  color: var(--pref-text-muted);
}
.pref-container .pref-sidebar .el-input__wrapper.is-focus,
.pref-container .pref-setting .el-input__wrapper.is-focus,
.pref-container .pref-setting .el-select__wrapper.is-focused,
.theme-picker.el-dialog .el-input__wrapper.is-focus,
.theme-picker.el-dialog .el-select__wrapper.is-focused {
  box-shadow: 0 0 0 2px var(--themeColor);
}
.pref-container .pref-setting .el-select__wrapper:not(.is-disabled):hover,
.pref-container .pref-setting .el-input__wrapper:hover {
  background-color: var(--editorColor10);
}

.pref-container .pref-setting::-webkit-scrollbar,
.pref-container .pref-sidebar .category::-webkit-scrollbar,
.theme-picker.el-dialog .theme-picker-grid::-webkit-scrollbar {
  width: 10px;
  background: transparent;
}
.pref-container .pref-setting::-webkit-scrollbar-thumb,
.pref-container .pref-sidebar .category::-webkit-scrollbar-thumb,
.theme-picker.el-dialog .theme-picker-grid::-webkit-scrollbar-thumb {
  border: 3px solid transparent;
  border-radius: 10px;
  background-clip: padding-box;
}

@media (forced-colors: active) {
  .pref-container .pref-sidebar .category .item.active,
  .pref-container .pref-setting .el-select__wrapper,
  .pref-container .pref-setting .el-input__wrapper {
    outline: 1px solid currentColor;
  }
}
</style>

<style>
.is-search-target {
  animation: preference-location 1.8s ease-out;
  outline-offset: 5px;
}
@keyframes preference-location {
  from { outline: 2px solid var(--themeColor); }
  to { outline: 2px solid transparent; }
}
@media (prefers-reduced-motion: reduce) {
  .is-search-target { animation-duration: 0.1s; }
}
</style>
