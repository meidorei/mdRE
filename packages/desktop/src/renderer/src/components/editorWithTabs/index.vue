<template>
  <div
    class="editor-with-tabs"
    :class="{ 'has-tabs': showTabBar }"
    :style="{ 'max-width': `calc(100vw - ${effectiveSideBarWidth}px)`, '--editor-min-width': `${MIN_EDITOR_WIDTH}px` }"
  >
    <tabs v-show="showTabBar" />
    <div class="container">
      <document-outline v-if="!outlineInSidebar" />
      <div class="document-body">
        <editor
          :markdown="markdown"
          :cursor="cursor"
          :text-direction="textDirection"
          :platform="platform"
        />
        <source-code
          v-if="sourceCode"
          :markdown="markdown"
          :source-index-cursor="sourceIndexCursor"
          :text-direction="textDirection"
        />
      </div>
    </div>
    <tab-notifications />
  </div>
</template>

<script setup lang="ts">
import { useLayoutStore } from '@/store/layout'
import { MIN_EDITOR_WIDTH } from '@/util/editorLayout'
import { storeToRefs } from 'pinia'
import DocumentOutline from './outline.vue'
import Tabs from './tabs.vue'
import Editor from './editor.vue'
import SourceCode from './sourceCode.vue'
import TabNotifications from './notifications.vue'

defineProps<{
  markdown: string
  // Tab cursor payloads cross the store boundary as unknown.
  cursor: unknown
  sourceIndexCursor?: unknown
  sourceCode: boolean
  showTabBar: boolean
  textDirection: string
  platform: string
}>()

const { effectiveSideBarWidth, outlineInSidebar } = storeToRefs(useLayoutStore())
</script>

<style scoped>
.editor-with-tabs {
  position: relative;
  height: 100%;
  flex: 1;
  min-width: 0;
  container: mdre-pane / inline-size;
  display: flex;
  flex-direction: column;

  overflow: hidden;
  background: var(--editorBgColor);
  & > .container {
    display: flex;
    position: relative;
    min-height: 0;
    flex: 1;
    overflow-x: auto;
    overflow-y: hidden;
  }
}
.document-body {
  position: relative;
  flex: 1;
  min-width: var(--editor-min-width);
  container-type: inline-size;
  height: 100%;
  overflow: hidden;
}
.container:has(.is-resizing) {
  cursor: col-resize;
  user-select: none;
}
</style>

<style>
/* Keep the search controls on screen when the document itself must scroll sideways. */
@container mdre-pane (max-width: 660px) {
  .editor-with-tabs .container .document-body:has(.search-bar:not([hidden])) { z-index: 7; }
  .editor-with-tabs .document-body .editor-wrapper .search-bar {
    position: fixed;
    top: calc(var(--titleBarHeight) + 9px);
    width: min(432px, calc(100vw - 20px));
    right: 10px;
    max-width: none;
    left: auto;
    z-index: 10;
  }
  .editor-with-tabs.has-tabs .document-body .editor-wrapper .search-bar {
    top: calc(var(--titleBarHeight) + 43px);
  }
  .editor-with-tabs .document-body .search-bar .input-wrapper input { flex-basis: 0; }
  .editor-with-tabs .document-body .search-bar .input-wrapper .controls { padding: 0; }
  .editor-with-tabs .document-body .search-bar .search-result { max-width: none; }
  .editor-with-tabs > .container:has(.search-bar:not([hidden])) {
    padding-top: 55px;
    box-sizing: border-box;
  }
  .editor-with-tabs > .container:has(.search-bar:not([hidden]) .replace) {
    padding-top: 93px;
  }
}
</style>
