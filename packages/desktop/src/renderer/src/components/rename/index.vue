<template>
  <div class="rename">
    <el-dialog
      v-model="showRename"
      :show-close="false"
      :modal="true"
      custom-class="ag-dialog-table"
      width="410px"
    >
      <template #header>
        <div class="search-wrapper">
          <div class="input-wrapper input-focus-border">
            <input
              ref="search"
              v-model="tempName"
              type="text"
              class="search"
              :aria-label="t('menu.file.rename')"
              @keyup.enter="confirm"
            >
            <button
              type="button"
              class="plain-button"
              :aria-label="t('menu.file.rename')"
              @click="confirm"
            >
              <el-icon
                :size="16"
                class="confirm-icon"
              >
                <Check />
              </el-icon>
            </button>
          </div>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import bus from '../../bus'
import { useEditorStore } from '@/store/editor'
import { Check } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const showRename = ref(false)
const tempName = ref('')
const search = ref<HTMLInputElement | null>(null)

const editorStore = useEditorStore()

const filename = computed(() => editorStore.currentFile?.filename ?? '')

const handleRename = () => {
  showRename.value = true
  tempName.value = filename.value
  nextTick(() => {
    if (search.value) {
      search.value.focus()
    }
  })
}

const confirm = () => {
  editorStore.RENAME(tempName.value)
  showRename.value = false
}

onMounted(() => {
  bus.on('rename', handleRename)
})

onBeforeUnmount(() => {
  bus.off('rename', handleRename)
})
</script>

<style>
.editor-middle .rename .el-dialog { margin: 15vh auto 18px; padding: 10px; }
.rename .el-dialog__header {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}
.rename .el-dialog__body {
  display: none;
}
</style>

<style scoped>
.search-wrapper .input-wrapper {
  display: flex;
  box-sizing: border-box;
  border: none;
  align-items: center;
  background: var(--ui-rest);
  color: var(--ui-ink);
  border-radius: 9px;
  padding: 5px;
}
.search-wrapper .input-wrapper:focus-within {
  box-shadow: inset 0 0 0 1px var(--ui-focus);
}
.search {
  width: 100%;
  height: 30px;
  outline: none;
  border: none;
  font-size: 14px;
  padding: 0 8px;
  margin: 0;
  min-width: 0;
  background: transparent;
  color: var(--ui-ink);
}
.search-wrapper svg {
  margin: 0 5px;
  width: 30px;
  height: 30px;
  color: var(--iconColor);
  transition: all 0.3s ease-in-out;
}
.search-wrapper svg:hover {
  color: var(--themeColor);
}
</style>
