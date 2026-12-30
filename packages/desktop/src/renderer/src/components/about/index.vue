<template>
  <div class="about-dialog">
    <el-dialog
      v-model="showAboutDialog"
      :show-close="windows"
      :modal="true"
      :title="prompt ? t('updates.readyTitle') : ''"
      custom-class="ag-dialog-table"
      :width="windows ? 'min(460px, 94vw)' : '400px'"
    >
      <img
        v-if="!prompt"
        class="logo"
        :src="logo"
        alt=""
      >
      <el-row v-if="!prompt">
        <el-col :span="24">
          <h3 class="title">
            {{ intro ? t('updates.whatsNew') : APP_NAME }}
          </h3>
        </el-col>
        <el-col :span="24">
          <div class="text">
            {{ store.appVersion }}
          </div>
        </el-col>
      </el-row>
      <section
        v-if="windows"
        class="update-section"
      >
        <template v-if="intro">
          <p>{{ t('updates.highlights') }}</p>
          <div class="update-actions">
            <el-button @click="openReleases">
              GitHub Releases
            </el-button>
            <el-button
              type="primary"
              @click="showAboutDialog = false"
            >
              {{ t('common.ok') }}
            </el-button>
          </div>
        </template>
        <template v-else>
          <div
            v-if="status?.packaged && !prompt"
            class="update-preference"
          >
            <label for="mdre-auto-update">{{ t(status.signed ? 'updates.automatic' : 'updates.notify') }}</label>
            <el-switch
              id="mdre-auto-update"
              :model-value="status.automatic"
              :disabled="restarting"
              @change="toggleAutomatic"
            />
          </div>
          <p role="status">
            {{ description }}
          </p>
          <progress
            v-if="status?.phase === 'downloading'"
            :value="status.progress"
            max="100"
          />
          <div class="update-actions">
            <el-button
              v-if="status?.phase === 'ready'"
              :disabled="restarting"
              @click="showAboutDialog = false"
            >
              {{ t('updates.later') }}
            </el-button>
            <el-button
              v-else
              @click="intro = true"
            >
              {{ t('updates.whatsNew') }}
            </el-button>
            <el-button
              type="primary"
              :disabled="working"
              @click="performAction"
            >
              {{ action }}
            </el-button>
          </div>
          <button
            v-if="!prompt"
            type="button"
            class="plain-button release-link"
            @click="openReleases"
          >
            GitHub Releases ↗
          </button>
        </template>
      </section>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UpdateStatus } from '@shared/types/ipc'
import notice from '@/services/notification'
import { APP_NAME } from 'common/appIdentity'
import { useMainStore } from '@/store'
import bus from '../../bus'
import logo from '../../assets/images/logo.png'

const showAboutDialog = ref(false)
const { t } = useI18n()
const windows = document.documentElement.hasAttribute('data-webview2')
const ipc = window.electron.ipcRenderer
const status = ref<UpdateStatus>()
const intro = ref(false)
const prompt = ref(false)
const restarting = ref(false)
const issue = ref('')

const store = useMainStore()

const showDialog = (): void => {
  prompt.value = false
  intro.value = false
  showAboutDialog.value = true
  bus.emit('editor-blur')
}

const working = computed(() => restarting.value || status.value?.phase === 'checking' || status.value?.phase === 'downloading')
const description = computed(() => {
  const s = status.value
  if (issue.value) return t(issue.value)
  if (!s || s.phase === 'idle') return ''
  return t('updates.' + s.phase, { version: s.version, progress: s.progress })
})
const action = computed(() => {
  switch (status.value?.phase) {
    case 'ready': return t('updates.restart')
    case 'available':
    case 'downloading': return t('updates.download')
    case 'manual': return t('updates.releases')
    default: return t('updates.check')
  }
})

const openReleases = async(): Promise<void> => {
  try {
    await ipc.invoke('mt::shell::open-external', 'https://github.com/meidorei/mdRE/releases')
  } catch {
    issue.value = 'updates.error'
  }
}

const toggleAutomatic = async(on: boolean | string | number): Promise<void> => {
  try {
    issue.value = ''
    status.value = await ipc.invoke('mt::updates::automatic', on === true)
  } catch {
    issue.value = 'updates.error'
  }
}

const check = async(download: boolean): Promise<void> => {
  issue.value = ''
  try {
    receive(await ipc.invoke(download ? 'mt::updates::download' : 'mt::updates::check'))
  } catch {
    issue.value = 'updates.error'
  }
}

const performAction = async(): Promise<void> => {
  if (working.value) return
  const phase = status.value?.phase
  if (phase === 'manual') return openReleases()
  if (phase !== 'ready') return check(phase === 'available')
  issue.value = ''
  restarting.value = true
  try {
    const result = await ipc.invoke('mt::updates::restart')
    if (result === 'busy') issue.value = 'updates.busy'
  } catch {
    issue.value = 'updates.failed'
  } finally {
    restarting.value = false
  }
}

const showCheck = (): void => {
  showDialog()
  if (!working.value && status.value?.phase !== 'ready') void check(false)
}

let lastNotice = ''
let claiming = false
let promptedVersion: string | null = null
const promptForRestart = async(version: string): Promise<void> => {
  if (claiming || !store.windowActive || !store.init || promptedVersion === version) return
  claiming = true
  const alreadyOpen = showAboutDialog.value
  try {
    if (!await ipc.invoke('mt::updates::claim-prompt', version)) return
    if (status.value?.phase !== 'ready' || status.value.version !== version) return
    promptedVersion = version
    // A manual download can finish in the already open About dialog.
    // Do not reopen it if the user just chose Later.
    if (alreadyOpen && !showAboutDialog.value) return
    if (!showAboutDialog.value) {
      showDialog()
      prompt.value = true
    }
    intro.value = false
  } catch {
    issue.value = 'updates.error'
  } finally {
    claiming = false
  }
}

const receive = (next: UpdateStatus): void => {
  status.value = next
  issue.value = ''
  if (next.phase === 'ready' && next.version) {
    void promptForRestart(next.version)
    return
  }
  prompt.value = false
  promptedVersion = null
  const id = next.phase + next.version
  const warning = next.phase === 'failed' || next.phase === 'invalid'
  if ((!warning && next.phase !== 'available' && next.phase !== 'manual') ||
    !store.windowActive || showAboutDialog.value || lastNotice === id) return
  lastNotice = id
  void notice.notify({
    title: APP_NAME,
    message: description.value,
    type: warning ? 'warning' : 'info',
    actions: [{ label: t('menu.help.about'), onClick: showDialog }]
  }).catch(() => {})
}

let unsubscribe: (() => void) | undefined
if (windows) {
  watch(() => store.init && store.windowActive, async ready => {
    if (!ready) return
    try {
      receive(await ipc.invoke('mt::updates::status'))
      if (status.value?.phase !== 'ready' && await ipc.invoke('mt::updates::intro') &&
        !prompt.value) {
        showDialog()
        intro.value = true
      }
    } catch {
      issue.value = 'updates.error'
    }
  }, { immediate: true })
}

onMounted(() => {
  bus.on('aboutDialog', showDialog)
  if (windows) {
    bus.on('checkForUpdates', showCheck)
    unsubscribe = ipc.on('mt::updates::changed', (_event, next) => receive(next))
  }
})

onBeforeUnmount(() => {
  bus.off('aboutDialog', showDialog)
  bus.off('checkForUpdates', showCheck)
  unsubscribe?.()
})
</script>

<style>
.about-dialog el-row,
.about-dialog el-col {
  display: block;
}

.editor-middle .about-dialog .el-dialog {
  margin: clamp(18px, 15vh, 158px) auto 18px;
  padding: 20px;
  max-height: min(80vh, calc(100vh - 36px));
}

.about-dialog img.logo {
  width: 70px;
  height: 70px;
  display: inherit;
  margin: 0 auto;
}

.about-dialog .title,
.about-dialog .text {
  min-height: 32px;
  text-align: center;
}

.about-dialog .title {
  font-size: 22px;
  color: var(--ui-ink);
  font-weight: 600;
  margin: 10px 0 0;
}
.about-dialog .text { font-size: 13px; color: var(--ui-secondary); }
.about-dialog .el-dialog__title {
  color: var(--ui-ink);
  font-weight: 600;
}

.about-dialog .update-section {
  margin: 10px 12px 0;
  color: var(--editorColor);
  line-height: 1.65;
  text-align: center;
  overflow-wrap: anywhere;
  max-height: 48vh;
  overflow: auto;
}

.update-section p {
  white-space: pre-line;
  text-align: left;
  margin: 10px 0 18px;
}

.update-preference, .update-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  text-align: left;
}

.update-preference { margin-bottom: 18px; }
.about-dialog .el-button { border-radius: 8px; }

.update-preference label {
  flex: 1;
}

.update-section progress {
  width: 100%;
  accent-color: var(--themeColor);
  margin-bottom: 12px;
}

.update-section .release-link {
  margin-top: 16px;
  color: var(--ui-focus);
  text-underline-offset: 3px;
}
</style>
