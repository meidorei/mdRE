import { afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import type { UpdateStatus } from '../../../src/shared/types/ipc'
import en from '../../../static/locales/en.json'
import About from '../../../src/renderer/src/components/about/index.vue'
import bus from '@/bus'
import notice from '@/services/notification'
import { useMainStore } from '@/store'

vi.mock('@/services/notification', () => ({ default: { notify: vi.fn().mockResolvedValue(undefined) } }))

let app: App | undefined
const settle = async(): Promise<void> => {
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

afterEach(() => {
  app?.unmount()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('data-webview2')
  document.body.replaceChildren()
})

async function mount(host: boolean, intro = false, grantPrompt = true) {
  const initial: UpdateStatus = {
    phase: 'idle', version: null, automatic: true, signed: false, packaged: true, progress: 0
  }
  let current = initial
  let push: (state: UpdateStatus) => void = () => {}
  const invoke = vi.fn(async(channel: string) => {
    if (channel === 'mt::updates::status') return current
    if (channel === 'mt::updates::claim-prompt') return grantPrompt
    if (channel === 'mt::updates::intro') return intro
    if (channel === 'mt::updates::check') return { ...initial, version: '1.2.3', phase: 'manual' }
    if (channel === 'mt::updates::restart') return 'canceled'
    return initial
  })
  const on = vi.fn((_channel: string, listener: (event: unknown, state: UpdateStatus) => void) => {
    push = next => {
      current = next
      listener({}, next)
    }
    return vi.fn()
  })
  vi.stubGlobal('electron', { process: { platform: 'win32', env: { MARKTEXT_VERSION_STRING: 'v1.0.0' } }, ipcRenderer: { invoke, on } })
  if (host) document.documentElement.setAttribute('data-webview2', '')
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp(About)
  app.use(createPinia())
  app.use(ElementPlus)
  app.use(createI18n({ legacy: false, locale: 'en', messages: { en } }))
  app.mount(root)
  useMainStore().SET_INITIALIZED()
  await settle()
  return {
    invoke,
    store: useMainStore(),
    offer: (phase: 'available' | 'invalid') => push({ ...initial, signed: true, version: '1.2.3', phase }),
    ready: () => push({ ...initial, signed: true, version: '1.2.3', phase: 'ready', progress: 100 })
  }
}

const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === label)

it('keeps Electron About independent of the Windows updater', async() => {
  const { invoke } = await mount(false)
  bus.emit('aboutDialog')
  await settle()
  expect(document.body.textContent).toContain('v1.0.0')
  expect(invoke).not.toHaveBeenCalled()
  expect(button(en.updates.check)).toBeUndefined()
})

it('checks from Help and only opens the fixed releases page without a key', async() => {
  const { invoke } = await mount(true)
  bus.emit('checkForUpdates')
  await settle()
  expect(document.body.textContent).toContain('v1.2.3')
  expect(button(en.updates.download)).toBeUndefined()
  button(en.updates.releases)?.click()
  expect(invoke).toHaveBeenCalledWith('mt::shell::open-external', 'https://github.com/meidorei/mdRE/releases')
})

it('prompts on download, respects Later across focus changes and waits for explicit restart', async() => {
  const { invoke, ready, store } = await mount(true)
  ready()
  await settle()
  expect(invoke).toHaveBeenCalledWith('mt::updates::claim-prompt', '1.2.3')
  expect(document.body.textContent).toContain(en.updates.readyTitle)
  expect(notice.notify).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('v1.2.3')
  expect(button(en.updates.restart)).toBeDefined()
  expect(button(en.updates.later)).toBeDefined()
  expect(document.querySelector('#mdre-auto-update')).toBeNull()
  button(en.updates.later)?.click()
  await settle()
  store.SET_WIN_STATUS(false)
  await settle()
  ready()
  store.SET_WIN_STATUS(true)
  await settle()
  expect(invoke.mock.calls.filter(([channel]) => channel === 'mt::updates::claim-prompt')).toHaveLength(1)
  expect(invoke).not.toHaveBeenCalledWith('mt::updates::restart')
  bus.emit('checkForUpdates')
  await settle()
  expect(invoke).not.toHaveBeenCalledWith('mt::updates::check')
  expect(document.querySelector('#mdre-auto-update')).not.toBeNull()
  button(en.updates.restart)?.click()
  await settle()
  expect(invoke).toHaveBeenCalledWith('mt::updates::restart')
})

it('waits for the editor to regain focus before prompting', async() => {
  const { invoke, ready, store } = await mount(true)
  store.SET_WIN_STATUS(false)
  await settle()
  ready()
  await settle()
  expect(invoke).not.toHaveBeenCalledWith('mt::updates::claim-prompt', '1.2.3')
  expect(button(en.updates.restart)).toBeUndefined()
  store.SET_WIN_STATUS(true)
  await settle()
  expect(button(en.updates.later)).toBeDefined()
})

it('keeps other windows quiet when one window already claimed the prompt', async() => {
  const { ready, invoke } = await mount(true, false, false)
  ready()
  await settle()
  expect(invoke).toHaveBeenCalledWith('mt::updates::claim-prompt', '1.2.3')
  expect(button(en.updates.restart)).toBeUndefined()
  expect(invoke).not.toHaveBeenCalledWith('mt::updates::restart')
})

it('warns when a background verification fails and never offers to run the package', async() => {
  const { offer, invoke } = await mount(true)
  offer('invalid')
  await settle()
  expect(notice.notify).toHaveBeenCalledWith(expect.objectContaining({
    type: 'warning', message: en.updates.invalid
  }))
  expect(button(en.updates.restart)).toBeUndefined()
  expect(invoke).not.toHaveBeenCalledWith('mt::updates::claim-prompt', '1.2.3')
})

it('offers restart for a verified update, and keeps the dialog usable after cancel', async() => {
  const { invoke, ready } = await mount(true)
  bus.emit('aboutDialog')
  ready()
  await settle()
  expect(document.body.textContent).toContain('v1.2.3')
  button(en.updates.restart)?.click()
  await settle()
  expect(invoke).toHaveBeenCalledWith('mt::updates::restart')
  expect(button(en.updates.restart)?.disabled).toBe(false)
})

it('downloads from the signed channel and blocks installation after a failed verification', async() => {
  const { invoke, offer } = await mount(true)
  bus.emit('aboutDialog')
  offer('available')
  await settle()
  expect(document.body.textContent).toContain(en.updates.automatic)
  button(en.updates.download)?.click()
  expect(invoke).toHaveBeenCalledWith('mt::updates::download')
  await settle()
  offer('invalid')
  await settle()
  expect(document.body.textContent).toContain(en.updates.invalid)
  expect(button(en.updates.restart)).toBeUndefined()
  expect(button(en.updates.download)).toBeUndefined()
  expect(button(en.updates.check)).toBeDefined()
})

it('opens local release highlights only when the host grants the introduction', async() => {
  await mount(true, true)
  expect(document.body.textContent).toContain(en.updates.highlights)
})
