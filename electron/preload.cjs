const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('stillWrite', Object.freeze({
  platform: 'electron',
  loadWorkspace: () => ipcRenderer.invoke('still-write:load-workspace'),
  saveWorkspace: (workspace) => ipcRenderer.invoke('still-write:save-workspace', workspace),
  exportText: (payload) => ipcRenderer.invoke('still-write:export-text', payload),
  showNotification: (payload) => ipcRenderer.invoke('still-write:show-notification', payload),
  onNotification: (callback) => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, payload) => {
      if (payload && typeof payload.title === 'string' && typeof payload.body === 'string') callback(payload)
    }
    ipcRenderer.on('still-write:notification-fired', listener)
    ipcRenderer.send('still-write:renderer-ready')
    return () => ipcRenderer.removeListener('still-write:notification-fired', listener)
  },
  onNotificationDismissed: (callback) => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, payload) => {
      if (payload && typeof payload.title === 'string' && typeof payload.body === 'string') callback(payload)
    }
    ipcRenderer.on('still-write:notification-dismissed', listener)
    return () => ipcRenderer.removeListener('still-write:notification-dismissed', listener)
  }
}))
