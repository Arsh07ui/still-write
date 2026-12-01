const { app, BrowserWindow, Notification, ipcMain, Menu, Tray, nativeImage } = require('electron')
const path = require('node:path')

// Register IPC handlers before the renderer asks for workspace data.
const { markDueReminders } = require('./storage.cjs')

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
    typeof payload.body === 'string' && payload.body.length <= 500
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
  const notification = new Notification({
    title: payload.title,
    body: payload.body,
    timeoutType: 'never'
  })
  activeNotifications.add(notification)
  notification.on('close', () => activeNotifications.delete(notification))
  notification.on('click', () => {
    activeNotifications.delete(notification)
    showMainWindow()
  })
  notification.show()
}

function publishReminderToRenderer(payload) {
  if (!mainWindow || mainWindow.isDestroyed() || !rendererReady) {
    pendingReminderEvents.push(payload)
    return
  }
  mainWindow.webContents.send('still-write:notification-fired', payload)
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
        reminderId: reminder.id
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
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0d1017',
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

  mainWindow.once('ready-to-show', () => mainWindow.show())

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
  app.setAppUserModelId('com.stillwrite.desktop')
  createWindow()
  createTray()
  void deliverDueReminders()
  setInterval(() => { void deliverDueReminders() }, REMINDER_CHECK_INTERVAL)

  app.on('activate', () => {
    showMainWindow()
  })
})

app.on('before-quit', () => { isQuitting = true })
