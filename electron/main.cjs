const { app, BrowserWindow, Notification, ipcMain, Menu, Tray, nativeImage } = require('electron')
const path = require('node:path')

// Register IPC handlers before the renderer asks for workspace data.
const { markDueReminders } = require('./storage.cjs')

// This must be set before windows or notifications are created so Windows shows
// the Still Write identity instead of Electron in its notification UI.
app.setAppUserModelId('com.stillwrite.desktop')

const REMINDER_CHECK_INTERVAL = 10_000
const pendingReminderEvents = []
const activeNotifications = new Set()
let mainWindow = null
let tray = null
let rendererReady = false
let isQuitting = false

function validNotificationPayload(payload) {
  return payload && typeof payload === 'object' &&
    typeof payload.title === 'string' && payload.title.length > 0 && payload.title.length <= 100 &&
    typeof payload.body === 'string' && payload.body.length <= 500 &&
    (payload.reminderId === undefined || typeof payload.reminderId === 'string') &&
    (payload.notificationId === undefined || typeof payload.notificationId === 'string')
}

ipcMain.handle('still-write:show-notification', async (event, payload) => {
  if (!validNotificationPayload(payload)) throw new Error('Invalid notification payload.')
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (!owner || owner.isDestroyed()) return { shown: false, reason: 'unavailable' }
  if (!Notification.isSupported()) return { shown: false, reason: 'unsupported' }

  try {
    showNativeNotification(payload)
    return { shown: true }
  } catch (error) {
    console.warn('Could not show desktop notification:', error)
    return { shown: false, reason: 'unavailable' }
  }
})

function showNativeNotification(payload) {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'app-icon.png'))
  const notification = new Notification({
    title: payload.title,
    body: payload.body,
    icon: icon.isEmpty() ? undefined : icon,
    timeoutType: 'never'
  })
  activeNotifications.add(notification)
  let dismissed = false
  const dismiss = () => {
    if (dismissed) return
    dismissed = true
    activeNotifications.delete(notification)
    publishNotificationDismissal(payload)
  }
  notification.on('close', dismiss)
  // Clicking a notification should acknowledge it without bringing the editor forward.
  notification.on('click', dismiss)
  notification.show()
}

function publishReminderToRenderer(payload) {
  if (!mainWindow || mainWindow.isDestroyed() || !rendererReady) {
    pendingReminderEvents.push(payload)
    return
  }
  mainWindow.webContents.send('still-write:notification-fired', payload)
}

function publishNotificationDismissal(payload) {
  if (!mainWindow || mainWindow.isDestroyed() || !rendererReady) return
  mainWindow.webContents.send('still-write:notification-dismissed', payload)
}

ipcMain.on('still-write:renderer-ready', event => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return
  rendererReady = true
  while (pendingReminderEvents.length > 0) {
    mainWindow.webContents.send('still-write:notification-fired', pendingReminderEvents.shift())
  }
})

async function deliverDueReminders() {
  try {
    const { reminders, desktopNotifications } = await markDueReminders()
    for (const reminder of reminders) {
      const body = (reminder.note || reminder.text || 'Your reminder is due.').slice(0, 180)
      const payload = {
        title: 'Still Write reminder',
        body,
        reminderId: reminder.id,
        notificationId: reminder.id
      }
      if (desktopNotifications && Notification.isSupported()) showNativeNotification(payload)
      publishReminderToRenderer(payload)
    }
  } catch (error) {
    console.error('Could not check scheduled reminders:', error)
  }
}

const isDevelopment = !app.isPackaged

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1000,
    minHeight: 680,
    // Show the light app shell immediately instead of waiting for the renderer.
    show: true,
    autoHideMenuBar: true,
    backgroundColor: '#f6f2e9',
    title: 'Still Write',
    icon: path.join(__dirname, 'app-icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('close', event => {
    if (isQuitting) return
    event.preventDefault()
    mainWindow.hide()
  })
  mainWindow.webContents.on('did-start-loading', () => { rendererReady = false })
  mainWindow.on('closed', () => {
    mainWindow = null
    rendererReady = false
  })

  if (isDevelopment) {
    mainWindow.loadURL('http://127.0.0.1:5173')
    if (process.env.STILL_WRITE_DEVTOOLS === '1') mainWindow.webContents.openDevTools()
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  return mainWindow
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'app-icon.png'))
  tray = new Tray(icon)
  tray.setToolTip('Still Write is running')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Still Write', click: showMainWindow },
    { type: 'separator' },
    { label: 'Quit Still Write', click: () => { isQuitting = true; app.quit() } }
  ]))
  tray.on('double-click', showMainWindow)
}

app.whenReady().then(() => {
  createWindow()
  createTray()
  void deliverDueReminders()
  setInterval(() => { void deliverDueReminders() }, REMINDER_CHECK_INTERVAL)

  app.on('activate', () => {
    showMainWindow()
  })
})

app.on('before-quit', () => { isQuitting = true })
