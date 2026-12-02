export type ThemeMode = 'dark' | 'light'
export type AppView = 'write' | 'remember' | 'history' | 'reminders' | 'settings'
export type SaveStatus = 'loading' | 'saved' | 'saving' | 'unsaved' | 'error'

export type HistoryVersion = {
  id: string
  title: string
  content: string
  createdAt: number
}

export type WritingDocument = {
  id: string
  title: string
  content: string
  createdAt: number
  updatedAt: number
  history: HistoryVersion[]
}

export type MemoryEntry = {
  id: string
  documentId: string
  documentTitle: string
  text: string
  note: string
  createdAt: number
}

export type Reminder = {
  id: string
  documentId: string
  documentTitle: string
  text: string
  note: string
  remindAt: number
  notifiedAt: number | null
}

export type WorkspaceSettings = {
  autosave: boolean
  theme: ThemeMode
  focusMinutes: number
  fontSize: number
  lineWidth: 'comfortable' | 'wide'
  desktopNotifications: boolean
  notificationSound: boolean
  notificationVolume: number
}

export type NotificationPayload = {
  title: string
  body: string
  reminderId?: string
  notificationId?: string
}
export type NotificationResult = { shown: boolean; reason?: 'unsupported' | 'unavailable' }

export type WorkspaceData = {
  schemaVersion: 1
  documents: WritingDocument[]
  activeDocumentId: string
  memories: MemoryEntry[]
  reminders: Reminder[]
  settings: WorkspaceSettings
}

export type SaveResult = {
  savedAt: number
  backupPath?: string
}
