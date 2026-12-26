// WebView2 requires the actual File objects in its out-of-band argument list.
// Keep the normal Tauri envelope so both the IPC and native handlers accept it.
;(function (key) {
  if (window.top !== window || window.location.origin !== 'http://tauri.localhost') return
  const view = window.chrome?.webview
  if (!view?.postMessageWithAdditionalObjects) return
  const post = view.postMessageWithAdditionalObjects.bind(view)
  const stringify = JSON.stringify
  Object.defineProperty(window, 'mdrePostFiles', {
    value (sequence, files) {
      const complete = window.__TAURI__.core.transformCallback(error => {
        if (error) console.error('File drop failed', error)
      }, true)
      post(stringify({
        cmd: 'desktop_file_drop',
        callback: complete,
        error: complete,
        payload: { sequence, count: files.length },
        __TAURI_INVOKE_KEY__: key
      }), files)
    }
  })
})('__MDRE_INVOKE_KEY__')
