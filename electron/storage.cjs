const { app, ipcMain, dialog } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')

const STORE_NAME = 'still-write-data.json'
const BACKUP_NAME = 'still-write-data.backup.json'
let writeQueue = Promise.resolve()

function getPaths() {
  const directory = app.getPath('userData')
  return {
    directory,
    storePath: path.join(directory, STORE_NAME),
    backupPath: path.join(directory, BACKUP_NAME)
  }
}

function isMissingFile(error) {
  return Boolean(error && error.code === 'ENOENT')
}

async function readJsonFile(filePath) {
  const raw = await fs.readFile(filePath, 'utf8')
  return { raw, data: JSON.parse(raw) }
}

async function atomicWrite(filePath, contents) {
  const tempPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`
  await fs.writeFile(tempPath, contents, { encoding: 'utf8', flag: 'wx' })

  try {
    await fs.rename(tempPath, filePath)
  } catch (error) {
    // Some Windows file-system situations do not replace an existing target.
    if (process.platform === 'win32' && error && ['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(error.code)) {
      await fs.rm(filePath, { force: true })
      await fs.rename(tempPath, filePath)
    } else {
      throw error
    }
  } finally {
    await fs.rm(tempPath, { force: true }).catch(() => {})
  }
}

async function saveWorkspaceFile(workspace) {
  const { directory, storePath, backupPath } = getPaths()
  await fs.mkdir(directory, { recursive: true })
  let workspaceToSave = workspace

  // Preserve the last valid workspace before replacing the current one.
  try {
    const previous = await readJsonFile(storePath)
    if (previous.data && typeof previous.data === 'object') {
      await atomicWrite(backupPath, previous.raw)

      // A renderer autosave can race with the scheduler's delivery update.
      // Never let an already-delivered reminder become pending again.
      if (Array.isArray(previous.data.reminders) && Array.isArray(workspace.reminders)) {
        const deliveredAtById = new Map(previous.data.reminders
          .filter(reminder => reminder && reminder.notifiedAt !== null && reminder.notifiedAt !== undefined)
          .map(reminder => [reminder.id, reminder.notifiedAt]))
        workspaceToSave = {
          ...workspace,
          reminders: workspace.reminders.map(reminder => {
            const deliveredAt = deliveredAtById.get(reminder.id)
            return reminder.notifiedAt == null && deliveredAt != null
              ? { ...reminder, notifiedAt: deliveredAt }
              : reminder
          })
        }
      }
    }
  } catch (error) {
    if (!isMissingFile(error) && !(error instanceof SyntaxError)) {
      throw new Error(`Could not prepare the previous-save backup: ${error.message || error}`)
    }
    // A first save or an already-corrupt primary file has no valid backup to copy.
  }

  const serialized = JSON.stringify(workspaceToSave, null, 2)
  await atomicWrite(storePath, serialized)
  return { savedAt: Date.now() }
}

async function loadWorkspaceFile() {
  const { storePath, backupPath } = getPaths()

  try {
    const primary = await readJsonFile(storePath)
    return primary.data
  } catch (primaryError) {
    try {
      const backup = await readJsonFile(backupPath)
      console.warn('Restored Still Write data from the previous-save backup.')
      return backup.data
    } catch (backupError) {
      if (isMissingFile(primaryError) && isMissingFile(backupError)) return null
      if (isMissingFile(backupError)) {
        throw new Error(`Could not read the saved workspace: ${primaryError.message || primaryError}`)
      }
      throw new Error(`The main workspace and its backup could not be read. Main: ${primaryError.message || primaryError}. Backup: ${backupError.message || backupError}`)
    }
  }
}

async function markDueReminders(now = Date.now()) {
  const job = writeQueue.then(async () => {
    const workspace = await loadWorkspaceFile()
    if (!workspace || !Array.isArray(workspace.reminders)) return { reminders: [], desktopNotifications: true }

    const due = workspace.reminders.filter(reminder =>
      reminder && reminder.notifiedAt === null &&
      typeof reminder.remindAt === 'number' && reminder.remindAt <= now
    )
    if (due.length === 0) {
      return { reminders: [], desktopNotifications: workspace.settings?.desktopNotifications !== false }
    }

    const dueIds = new Set(due.map(reminder => reminder.id))
    const updatedAt = Date.now()
    const nextWorkspace = {
      ...workspace,
      reminders: workspace.reminders.map(reminder =>
        dueIds.has(reminder.id) ? { ...reminder, notifiedAt: updatedAt } : reminder
      )
    }
    await saveWorkspaceFile(nextWorkspace)
    return {
      reminders: due,
      desktopNotifications: workspace.settings?.desktopNotifications !== false
    }
  })

  writeQueue = job.catch(() => {})
  return job
}

ipcMain.handle('still-write:load-workspace', async () => loadWorkspaceFile())

ipcMain.handle('still-write:save-workspace', async (_event, workspace) => {
  if (!workspace || typeof workspace !== 'object' || !Array.isArray(workspace.documents)) {
    throw new Error('Invalid workspace data. The save was not written.')
  }

  // Serialize disk writes so two saves cannot race over the same files.
  const job = writeQueue.then(() => saveWorkspaceFile(workspace))
  writeQueue = job.catch(() => {})
  return job
})

ipcMain.handle('still-write:export-text', async (_event, payload) => {
  const requestedName = typeof payload?.fileName === 'string' ? payload.fileName : 'Still Write note.txt'
  const fileName = path.basename(requestedName).replace(/[\\/:*?"<>|]/g, '-')
  const content = typeof payload?.content === 'string' ? payload.content : ''

  const result = await dialog.showSaveDialog({
    title: 'Export document',
    defaultPath: fileName,
    filters: [{ name: 'Text document', extensions: ['txt'] }]
  })

  if (result.canceled || !result.filePath) return { canceled: true }

  await fs.writeFile(result.filePath, content, 'utf8')
  return { canceled: false, filePath: result.filePath }
})

module.exports = { markDueReminders }
