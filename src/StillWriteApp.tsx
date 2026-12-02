import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { FormEvent } from 'react'
import {
  AlarmClock,
  ArrowLeft,
  Brain,
  Check,
  CheckCircle2,
  Clock3,
  Download,
  FileText,
  Focus,
  History,
  Lightbulb,
  PenLine,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
  Trash2,
  X
} from 'lucide-react'
import type {
  AppView,
  HistoryVersion,
  MemoryEntry,
  NotificationPayload,
  Reminder,
  SaveStatus,
  ThemeMode,
  WorkspaceData,
  WritingDocument
} from './types'

const WORKSPACE_KEY = 'still-write-workspace'
const LEGACY_DRAFT_KEY = 'still-write-draft'
const MAX_HISTORY = 30
const AUTOSAVE_DELAY = 800
const SNAPSHOT_INTERVAL = 60_000

type ActiveAlert = NotificationPayload & { id: string }

function makeId() {
  return crypto.randomUUID()
}

function makeDocument(): WritingDocument {
  const now = Date.now()
  return {
    id: makeId(),
    title: 'Untitled',
    content: '',
    createdAt: now,
    updatedAt: now,
    history: []
  }
}

function defaultWorkspace(): WorkspaceData {
  const doc = makeDocument()
  return {
    schemaVersion: 1,
    documents: [doc],
    activeDocumentId: doc.id,
    memories: [],
    reminders: [],
    settings: {
      autosave: true,
      theme: 'light',
      focusMinutes: 25,
      fontSize: 18,
      lineWidth: 'comfortable',
      desktopNotifications: true,
      notificationSound: true,
      notificationVolume: 0.65
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeDocument(value: unknown): WritingDocument | null {
  if (!isRecord(value)) return null
  if (
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.content !== 'string'
  ) return null

  const history = Array.isArray(value.history)
    ? value.history.filter((item): item is HistoryVersion =>
        isRecord(item) &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.content === 'string' &&
        typeof item.createdAt === 'number'
      )
    : []

  const now = Date.now()
  return {
    id: value.id,
    title: value.title || 'Untitled',
    content: value.content,
    createdAt: typeof value.createdAt === 'number' ? value.createdAt : now,
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : now,
    history: history.slice(0, MAX_HISTORY)
  }
}

function normalizeWorkspace(value: unknown): WorkspaceData | null {
  if (!isRecord(value) || !Array.isArray(value.documents)) return null
  const documents = value.documents
    .map(normalizeDocument)
    .filter((doc): doc is WritingDocument => doc !== null)

  if (documents.length === 0) return null

  const activeDocumentId =
    typeof value.activeDocumentId === 'string' &&
    documents.some(doc => doc.id === value.activeDocumentId)
      ? value.activeDocumentId
      : documents[0].id

  const memories: MemoryEntry[] = Array.isArray(value.memories)
    ? value.memories.filter((item): item is MemoryEntry =>
        isRecord(item) &&
        typeof item.id === 'string' &&
        typeof item.documentId === 'string' &&
        typeof item.text === 'string' &&
        typeof item.createdAt === 'number'
      )
    : []

  const reminders: Reminder[] = Array.isArray(value.reminders)
    ? value.reminders.filter((item): item is Reminder =>
        isRecord(item) &&
        typeof item.id === 'string' &&
        typeof item.documentId === 'string' &&
        typeof item.text === 'string' &&
        typeof item.remindAt === 'number'
      )
    : []

  const rawSettings = isRecord(value.settings) ? value.settings : {}
  const theme: ThemeMode = rawSettings.theme === 'dark' ? 'dark' : 'light'
  // Allow any whole-minute focus duration from 1 to 240 minutes.
  const requestedFocusMinutes = Number(rawSettings.focusMinutes)
  const focusMinutes = Number.isInteger(requestedFocusMinutes) &&
    requestedFocusMinutes >= 1 && requestedFocusMinutes <= 240
      ? requestedFocusMinutes
      : 25
  const fontSize = [16, 18, 20, 22].includes(Number(rawSettings.fontSize))
    ? Number(rawSettings.fontSize)
    : 18

  return {
    schemaVersion: 1,
    documents,
    activeDocumentId,
    memories,
    reminders,
    settings: {
      autosave: rawSettings.autosave !== false,
      theme,
      focusMinutes,
      fontSize,
      lineWidth: rawSettings.lineWidth === 'wide' ? 'wide' : 'comfortable',
      desktopNotifications: rawSettings.desktopNotifications !== false,
      notificationSound: rawSettings.notificationSound !== false,
      notificationVolume: Number.isFinite(Number(rawSettings.notificationVolume))
        ? Math.min(1, Math.max(0, Number(rawSettings.notificationVolume)))
        : 0.65
    }
  }
}

async function loadWorkspace(): Promise<WorkspaceData> {
  // In Electron, the main process reads a file inside app.getPath('userData').
  if (window.stillWrite) {
    const stored = await window.stillWrite.loadWorkspace()
    const normalized = normalizeWorkspace(stored)
    if (normalized) return normalized
  }

  // Browser preview: reload the workspace saved by the localStorage fallback.
  try {
    const browserSaved = localStorage.getItem(WORKSPACE_KEY)
    if (browserSaved) {
      const normalized = normalizeWorkspace(JSON.parse(browserSaved))
      if (normalized) return normalized
    }
  } catch (error) {
    console.error('Browser workspace restore failed:', error)
  }

  // Migration path for the earlier single-draft localStorage prototype.
  try {
    const legacy = localStorage.getItem(LEGACY_DRAFT_KEY)
    if (legacy) {
      const parsed: unknown = JSON.parse(legacy)
      const old = isRecord(parsed) ? parsed : {}
      const doc = makeDocument()
      doc.title = typeof old.title === 'string' ? old.title : 'Untitled'
      doc.content = typeof old.content === 'string' ? old.content : ''
      const base = defaultWorkspace()
      return {
        ...base,
        documents: [doc],
        activeDocumentId: doc.id,
        settings: {
          ...base.settings,
          autosave: localStorage.getItem('autosave') !== 'false',
          theme: localStorage.getItem('still-write-theme') === 'dark' ? 'dark' : 'light'
        }
      }
    }
  } catch (error) {
    console.error('Legacy draft migration failed:', error)
  }

  return defaultWorkspace()
}

async function writeWorkspace(data: WorkspaceData) {
  if (window.stillWrite) {
    await window.stillWrite.saveWorkspace(data)
    return
  }

  // Browser preview fallback only. Electron mode uses the disk-backed bridge above.
  localStorage.setItem(WORKSPACE_KEY, JSON.stringify(data))
}

function countWords(text: string) {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  }).format(timestamp)
}

function toDateTimeLocal(timestamp: number) {
  const date = new Date(timestamp)
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(timestamp - offset).toISOString().slice(0, 16)
}

function formatClock(seconds: number) {
  const safe = Math.max(0, seconds)
  const minutes = Math.floor(safe / 60).toString().padStart(2, '0')
  const remaining = (safe % 60).toString().padStart(2, '0')
  return `${minutes}:${remaining}`
}

export default function StillWriteApp() {
  const [workspace, setWorkspace] = useState<WorkspaceData>(() => defaultWorkspace())
  const workspaceRef = useRef(workspace)
  const [ready, setReady] = useState(false)
  const readyRef = useRef(false)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading')
  const [view, setView] = useState<AppView>('write')
  const [focusMode, setFocusMode] = useState(false)
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState('')
  const [activeAlerts, setActiveAlerts] = useState<ActiveAlert[]>([])
  const activeAlertsRef = useRef<ActiveAlert[]>([])
  const activeAlert = activeAlerts[0] ?? null
  const [selectedText, setSelectedText] = useState('')
  const [pendingMemoryText, setPendingMemoryText] = useState<string | null>(null)
  const [memoryNoteDraft, setMemoryNoteDraft] = useState('')
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const notificationAudioRef = useRef<HTMLAudioElement | null>(null)

  const dismissAlarm = useCallback((notificationId?: string) => {
    const current = activeAlertsRef.current
    const next = notificationId
      ? current.filter(alert => alert.id !== notificationId)
      : current.slice(1)

    activeAlertsRef.current = next
    setActiveAlerts(next)

    if (next.length > 0) return
    const audio = notificationAudioRef.current
    if (audio) {
      audio.pause()
      audio.currentTime = 0
      audio.loop = false
    }
  }, [])

  const activateAlarm = useCallback(async (payload: NotificationPayload) => {
    const settings = workspaceRef.current.settings
    if (!settings.desktopNotifications) return
    const id = payload.notificationId ?? payload.reminderId ?? `${payload.title}:${payload.body}`

    if (activeAlertsRef.current.some(alert => alert.id === id)) return
    const next = [...activeAlertsRef.current, { ...payload, id }]
    activeAlertsRef.current = next
    setActiveAlerts(next)

    if (settings.notificationSound) {
      try {
        const audio = notificationAudioRef.current ?? new Audio('/sounds/notification.wav')
        notificationAudioRef.current = audio
        audio.volume = settings.notificationVolume
        audio.loop = true
        audio.currentTime = 0
        await audio.play()
      } catch (error) {
        console.warn('Notification sound could not be played:', error)
      }
    }

  }, [])

  const sendNotification = useCallback(async (title: string, body: string) => {
    if (!workspaceRef.current.settings.desktopNotifications) return
    const payload: NotificationPayload = { title, body, notificationId: makeId() }
    await activateAlarm(payload)
    if (window.stillWrite) {
      const result = await window.stillWrite.showNotification(payload)
      if (!result.shown && result.reason === 'unsupported') setToast('Desktop notifications are not supported on this device.')
      return
    }
    if (!('Notification' in window)) {
      setToast('Desktop notifications are not available in this browser preview.')
      return
    }
    if (Notification.permission === 'granted') new Notification(title, { body })
    else if (Notification.permission === 'default') {
      const permission = await Notification.requestPermission()
      if (permission === 'granted') new Notification(title, { body })
      else setToast('Notification permission was not granted.')
    } else setToast('Notification permission is blocked in system settings.')
  }, [activateAlarm])

  const [timerEndAt, setTimerEndAt] = useState<number | null>(null)
  const [pausedSeconds, setPausedSeconds] = useState(25 * 60)
  const [timerNow, setTimerNow] = useState(Date.now())
  const [focusMinutesInput, setFocusMinutesInput] = useState('25')
  const [reminderText, setReminderText] = useState('')
  const [reminderNote, setReminderNote] = useState('')
  const [reminderDate, setReminderDate] = useState(toDateTimeLocal(Date.now() + 60 * 60 * 1000))

  const activeDocument = workspace.documents.find(
    doc => doc.id === workspace.activeDocumentId
  ) ?? workspace.documents[0] ?? makeDocument()

  const filteredDocuments = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return workspace.documents
    return workspace.documents.filter(doc =>
      doc.title.toLowerCase().includes(normalized) ||
      doc.content.toLowerCase().includes(normalized)
    )
  }, [workspace.documents, query])

  const updateWorkspace = useCallback((updater: (current: WorkspaceData) => WorkspaceData) => {
    const next = updater(workspaceRef.current)
    workspaceRef.current = next
    setWorkspace(next)
    if (readyRef.current && !next.settings.autosave) setSaveStatus('unsaved')
    return next
  }, [])

  useEffect(() => {
    let cancelled = false
    loadWorkspace()
      .then(data => {
        if (cancelled) return
        workspaceRef.current = data
        setWorkspace(data)
        setPausedSeconds(data.settings.focusMinutes * 60)
        setFocusMinutesInput(String(data.settings.focusMinutes))
        readyRef.current = true
        setReady(true)
        setSaveStatus('saved')
      })
      .catch(error => {
        console.error('Workspace load failed:', error)
        if (!cancelled) {
          readyRef.current = true
          setReady(true)
          setSaveStatus('error')
          const detail = error instanceof Error ? error.message : String(error)
          setToast(`Could not load saved workspace: ${detail}`)
        }
      })
    return () => { cancelled = true }
  }, [])

  const saveWorkspace = useCallback(async (forceSnapshot = false) => {
    let next = workspaceRef.current
    const currentDoc = next.documents.find(doc => doc.id === next.activeDocumentId)

    if (currentDoc && currentDoc.content.trim()) {
      const lastVersion = currentDoc.history[0]
      const changedSinceSnapshot = !lastVersion ||
        lastVersion.content !== currentDoc.content ||
        lastVersion.title !== currentDoc.title
      const timeForSnapshot = !lastVersion ||
        Date.now() - lastVersion.createdAt >= SNAPSHOT_INTERVAL

      if (changedSinceSnapshot && (forceSnapshot || timeForSnapshot)) {
        const snapshot: HistoryVersion = {
          id: makeId(),
          title: currentDoc.title,
          content: currentDoc.content,
          createdAt: Date.now()
        }
        next = {
          ...next,
          documents: next.documents.map(doc =>
            doc.id === currentDoc.id
              ? { ...doc, history: [snapshot, ...doc.history].slice(0, MAX_HISTORY) }
              : doc
          )
        }
        workspaceRef.current = next
        setWorkspace(next)
      }
    }

    setSaveStatus('saving')
    try {
      await writeWorkspace(next)
      setSaveStatus('saved')
    } catch (error) {
      console.error('Workspace save failed:', error)
      setSaveStatus('error')
      const detail = error instanceof Error ? error.message : String(error)
      setToast(`Save failed: ${detail}`)
    }
  }, [])

  // Debounced autosave. The saved data lives in an app-data file in Electron.
  useEffect(() => {
    if (!ready || !workspace.settings.autosave) return
    setSaveStatus('saving')
    const timer = window.setTimeout(() => { void saveWorkspace(false) }, AUTOSAVE_DELAY)
    return () => window.clearTimeout(timer)
  }, [workspace, ready, saveWorkspace])

  // Ctrl+S / Cmd+S saves immediately and creates a history checkpoint.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveWorkspace(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [saveWorkspace])

  // Apply the selected theme.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', workspace.settings.theme)
  }, [workspace.settings.theme])

  // Warn before leaving when there are unsaved changes.
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (saveStatus === 'unsaved' || saveStatus === 'saving' || saveStatus === 'error') {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [saveStatus])

  // Update the countdown display and detect timer completion.
  useEffect(() => {
    if (timerEndAt === null) return
    const interval = window.setInterval(() => {
      const now = Date.now()
      setTimerNow(now)
      if (now >= timerEndAt) {
        setTimerEndAt(null)
        setPausedSeconds(0)
        setToast('Focus session complete. Take a short break.')
        void sendNotification('Still Write', 'Focus session complete. Take a short break.')
      }
    }, 500)
    return () => window.clearInterval(interval)
  }, [timerEndAt, sendNotification])

  // Fire reminders while the application is running.
  useEffect(() => {
    if (!ready) return

    if (window.stillWrite) {
      const unsubscribeNotification = window.stillWrite.onNotification(payload => {
        if (payload.reminderId) {
          const notifiedAt = Date.now()
          const next = {
            ...workspaceRef.current,
            reminders: workspaceRef.current.reminders.map(reminder =>
              reminder.id === payload.reminderId && reminder.notifiedAt === null
                ? { ...reminder, notifiedAt }
                : reminder
            )
          }
          workspaceRef.current = next
          setWorkspace(next)
          // The main process records delivery first. This renderer write keeps the
          // open window in sync and makes a duplicate delivery harmless.
          void writeWorkspace(next).catch(error => {
            console.error('Could not persist reminder delivery state:', error)
          })
        }
        void activateAlarm(payload)
      })

      const unsubscribeDismissal = window.stillWrite.onNotificationDismissed(payload => {
        dismissAlarm(payload.notificationId ?? payload.reminderId)
      })

      return () => {
        unsubscribeNotification()
        unsubscribeDismissal()
      }
    }

    const checkReminders = () => {
      const now = Date.now()
      const due = workspaceRef.current.reminders.filter(
        reminder => reminder.notifiedAt === null && reminder.remindAt <= now
      )
      if (due.length === 0) return

      const dueIds = new Set(due.map(item => item.id))
      const next = {
        ...workspaceRef.current,
        reminders: workspaceRef.current.reminders.map(item =>
          dueIds.has(item.id) ? { ...item, notifiedAt: now } : item
        )
      }
      workspaceRef.current = next
      setWorkspace(next)
      // Record that notifications were delivered so they do not repeat after restart.
      void writeWorkspace(next).catch(error => {
        console.error('Could not persist reminder delivery state:', error)
      })

      due.forEach(reminder => {
        const message = reminder.note || reminder.text
        setToast(`Reminder: ${message.slice(0, 90)}`)
        void sendNotification('Still Write reminder', message.slice(0, 180))
      })
    }

    checkReminders()
    const interval = window.setInterval(checkReminders, 10_000)
    return () => window.clearInterval(interval)
  }, [ready, sendNotification, activateAlarm, dismissAlarm])

  const testNotificationSound = async () => {
    const settings = workspaceRef.current.settings
    if (!settings.notificationSound) {
      setToast('Turn on notification sound to test it.')
      return
    }
    try {
      const audio = new Audio('/sounds/notification.wav')
      audio.volume = settings.notificationVolume
      audio.loop = false
      audio.currentTime = 0
      await audio.play()
      setToast('Notification sound played.')
    } catch (error) {
      console.warn('Notification sound could not be played:', error)
      setToast('Could not play notification sound. Try clicking the button again.')
    }
  }

  // Automatically clear transient toast messages.
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 5000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const mutateActiveDocument = (changes: Partial<WritingDocument>) => {
    updateWorkspace(current => ({
      ...current,
      documents: current.documents.map(doc =>
        doc.id === current.activeDocumentId
          ? { ...doc, ...changes, updatedAt: Date.now() }
          : doc
      )
    }))
    if (!workspaceRef.current.settings.autosave) setSaveStatus('unsaved')
  }

  const createNewDocument = () => {
    const doc = makeDocument()
    updateWorkspace(current => ({
      ...current,
      documents: [doc, ...current.documents],
      activeDocumentId: doc.id
    }))
    setView('write')
    setSelectedText('')
    if (!workspaceRef.current.settings.autosave) setSaveStatus('unsaved')
  }

  const selectDocument = (id: string) => {
    updateWorkspace(current => ({ ...current, activeDocumentId: id }))
    setView('write')
    setSelectedText('')
  }

  const deleteDocument = (doc: WritingDocument) => {
    if (workspace.documents.length <= 1) {
      setToast('Keep at least one document in Still Write.')
      return
    }
    if (!window.confirm(`Delete “${doc.title || 'Untitled'}”? This also removes its reminders and saved memories.`)) return

    updateWorkspace(current => {
      const documents = current.documents.filter(item => item.id !== doc.id)
      const activeDocumentId = current.activeDocumentId === doc.id
        ? documents[0].id
        : current.activeDocumentId
      return {
        ...current,
        documents,
        activeDocumentId,
        memories: current.memories.filter(item => item.documentId !== doc.id),
        reminders: current.reminders.filter(item => item.documentId !== doc.id)
      }
    })
    setToast('Document deleted.')
  }

  const changeSetting = <K extends keyof WorkspaceData['settings']>(key: K, value: WorkspaceData['settings'][K]) => {
    updateWorkspace(current => ({
      ...current,
      settings: { ...current.settings, [key]: value }
    }))
    const currentAudio = notificationAudioRef.current
    if (key === 'notificationSound' && currentAudio) {
      if (value === false) {
        currentAudio.pause()
        currentAudio.currentTime = 0
        currentAudio.loop = false
      } else if (activeAlert) {
        currentAudio.volume = workspaceRef.current.settings.notificationVolume
        currentAudio.loop = true
        void currentAudio.play().catch(error => console.warn('Notification sound could not be resumed:', error))
      }
    }
    if (key === 'notificationVolume' && currentAudio && typeof value === 'number') currentAudio.volume = value
    if (key === 'autosave' || key === 'desktopNotifications' || key === 'notificationSound' || key === 'notificationVolume' || !workspaceRef.current.settings.autosave) {
      void saveWorkspace(false)
    }
  }

  const captureSelection = () => {
    const editor = editorRef.current
    if (!editor || editor.selectionStart === editor.selectionEnd) {
      setSelectedText('')
      return
    }
    setSelectedText(activeDocument.content.slice(editor.selectionStart, editor.selectionEnd).trim())
  }

  const saveSelectionToMemory = () => {
    if (!selectedText) return
    setMemoryNoteDraft('')
    setPendingMemoryText(selectedText)
  }

  const confirmSaveMemory = () => {
    if (pendingMemoryText === null) return
    const entry: MemoryEntry = {
      id: makeId(),
      documentId: activeDocument.id,
      documentTitle: activeDocument.title,
      text: pendingMemoryText,
      note: memoryNoteDraft.trim(),
      createdAt: Date.now()
    }
    updateWorkspace(current => ({ ...current, memories: [entry, ...current.memories] }))
    setSelectedText('')
    setPendingMemoryText(null)
    setView('remember')
    setToast('Saved to long-term memory.')
  }

  const prepareReminder = () => {
    if (!selectedText) return
    setReminderText(selectedText)
    setReminderNote('')
    setReminderDate(toDateTimeLocal(Date.now() + 60 * 60 * 1000))
    setView('reminders')
  }

  const createReminder = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const remindAt = new Date(reminderDate).getTime()
    if (!reminderText.trim() || !Number.isFinite(remindAt) || remindAt <= Date.now()) {
      setToast('Choose a future reminder time.')
      return
    }
    const reminder: Reminder = {
      id: makeId(),
      documentId: activeDocument.id,
      documentTitle: activeDocument.title,
      text: reminderText.trim(),
      note: reminderNote.trim(),
      remindAt,
      notifiedAt: null
    }
    updateWorkspace(current => ({ ...current, reminders: [reminder, ...current.reminders] }))
    setReminderText('')
    setReminderNote('')
    setToast('Reminder created. Still Write will notify you while it is running.')
  }

  const deleteMemory = (id: string) => {
    updateWorkspace(current => ({
      ...current,
      memories: current.memories.filter(item => item.id !== id)
    }))
  }

  const deleteReminder = (id: string) => {
    updateWorkspace(current => ({
      ...current,
      reminders: current.reminders.filter(item => item.id !== id)
    }))
  }

  const restoreHistory = (version: HistoryVersion) => {
    if (!window.confirm('Restore this version? Your current text will be saved as a history checkpoint first.')) return
    const doc = workspaceRef.current.documents.find(item => item.id === workspaceRef.current.activeDocumentId)
    if (!doc) return
    const checkpoint: HistoryVersion = {
      id: makeId(), title: doc.title, content: doc.content, createdAt: Date.now()
    }
    updateWorkspace(current => ({
      ...current,
      documents: current.documents.map(item => item.id === doc.id
        ? {
            ...item,
            title: version.title,
            content: version.content,
            updatedAt: Date.now(),
            history: [checkpoint, ...item.history].slice(0, MAX_HISTORY)
          }
        : item
      )
    }))
    setView('write')
    setToast('Previous version restored.')
  }

  const exportCurrentDocument = async () => {
    const fileName = `${(activeDocument.title || 'Untitled').replace(/[\\/:*?"<>|]/g, '-')}.txt`
    const content = activeDocument.content
    try {
      if (window.stillWrite) {
        await window.stillWrite.exportText({ fileName, content })
      } else {
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = fileName
        anchor.click()
        URL.revokeObjectURL(url)
      }
    } catch (error) {
      console.error('Export failed:', error)
      setToast('Could not export this document.')
    }
  }

  const startTimer = () => {
    if (pausedSeconds <= 0) setPausedSeconds(workspace.settings.focusMinutes * 60)
    setTimerEndAt(Date.now() + Math.max(1, pausedSeconds || workspace.settings.focusMinutes * 60) * 1000)
  }

  const pauseTimer = () => {
    if (timerEndAt === null) return
    setPausedSeconds(Math.max(0, Math.ceil((timerEndAt - Date.now()) / 1000)))
    setTimerEndAt(null)
  }

  const resetTimer = () => {
    setTimerEndAt(null)
    setPausedSeconds(workspace.settings.focusMinutes * 60)
  }

  const applyFocusDuration = () => {
    const minutes = Number(focusMinutesInput)

    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
      setToast('Enter a whole number between 1 and 240 minutes.')
      setFocusMinutesInput(String(workspace.settings.focusMinutes))
      return
    }

    changeSetting('focusMinutes', minutes)
    setTimerEndAt(null)
    setPausedSeconds(minutes * 60)
    setTimerNow(Date.now())
    setToast(`Focus session set to ${minutes} minutes.`)
  }

  const remainingSeconds = timerEndAt === null
    ? pausedSeconds
    : Math.max(0, Math.ceil((timerEndAt - timerNow) / 1000))

  const activeHistory = activeDocument.history
  const upcomingReminders = workspace.reminders.filter(item => item.notifiedAt === null).sort((a, b) => a.remindAt - b.remindAt)
  const completedReminders = workspace.reminders.filter(item => item.notifiedAt !== null)

  if (!ready) {
    return (
      <div className="sw-loading">
        <div className="sw-brand-mark"><PenLine size={22} /></div>
        <p>Opening your writing space…</p>
      </div>
    )
  }

  return (
    <div className={`sw-app ${focusMode ? 'sw-focus-mode' : ''}`}>
      {!focusMode && (
        <aside className="sw-sidebar">
          <div className="sw-brand">
            <div className="sw-brand-mark"><PenLine size={20} /></div>
            <div><strong>Still Write</strong><small>A place for your thoughts</small></div>
          </div>

            <div className="sw-section-label">Workspace</div>
          <nav className="sw-nav">
            <button className={view === 'write' ? 'active' : ''} onClick={() => setView('write')}><PenLine size={17} /> Write</button>
            <button className={view === 'remember' ? 'active' : ''} onClick={() => setView('remember')}><Brain size={17} /> Remember <span className="sw-count">{workspace.memories.length}</span></button>
            <button className={view === 'history' ? 'active' : ''} onClick={() => setView('history')}><History size={17} /> History</button>
            <button className={view === 'reminders' ? 'active' : ''} onClick={() => setView('reminders')}><AlarmClock size={17} /> Reminders <span className="sw-count">{upcomingReminders.length}</span></button>
          </nav>

          <div className="sw-documents-heading">
            <span>Documents</span>
            <button className="sw-icon-button" title="New document" onClick={createNewDocument}><Plus size={17} /></button>
          </div>
          <label className="sw-search"><Search size={14} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a document" /></label>
          <div className="sw-doc-list">
            {filteredDocuments.map(doc => (
              <div className={`sw-doc-row ${doc.id === activeDocument.id ? 'active' : ''}`} key={doc.id}>
                <button className="sw-doc-select" onClick={() => selectDocument(doc.id)} title={doc.title}>
                  <FileText size={16} /><span>{doc.title || 'Untitled'}</span>
                </button>
                <button className="sw-doc-delete" title="Delete document" onClick={() => deleteDocument(doc)}><Trash2 size={14} /></button>
              </div>
            ))}
            {filteredDocuments.length === 0 && <p className="sw-empty-small">No matching documents.</p>}
          </div>

          <button className={`sw-settings-link ${view === 'settings' ? 'active' : ''}`} onClick={() => setView('settings')}><Settings size={18} /> Settings</button>
        </aside>
      )}

      <main className="sw-main">
        <header className="sw-header">
          <div className="sw-header-title">
            {focusMode && <button className="sw-icon-button" onClick={() => setFocusMode(false)} title="Exit focus mode"><ArrowLeft size={18} /></button>}
            {view === 'write' ? (
              <input
                className="sw-title-input"
                value={activeDocument.title}
                onChange={event => mutateActiveDocument({ title: event.target.value })}
                onBlur={() => { if (!activeDocument.title.trim()) mutateActiveDocument({ title: 'Untitled' }) }}
                aria-label="Document title"
              />
            ) : (
              <h1>{view === 'remember' ? 'Remember' : view === 'history' ? 'Writing history' : view === 'reminders' ? 'Reminders' : 'Settings'}</h1>
            )}
            <span className={`sw-save-state ${saveStatus}`}>
              {saveStatus === 'saving' && <span className="sw-spinner" />}
              {saveStatus === 'saved' && <CheckCircle2 size={14} />}
              {saveStatus === 'unsaved' && <span className="sw-unsaved-dot" />}
              {saveStatus === 'error' && <X size={14} />}
              {saveStatus === 'saved' ? 'Saved locally' : saveStatus === 'saving' ? 'Saving…' : saveStatus === 'unsaved' ? 'Unsaved changes' : saveStatus === 'error' ? 'Save failed' : 'Loading'}
            </span>
          </div>
          <div className="sw-header-actions">
            <div className="sw-timer-chip"><Clock3 size={15} /><span>{formatClock(remainingSeconds)}</span></div>
            <button className="sw-button secondary" onClick={() => void exportCurrentDocument()}><Download size={15} /> Export</button>
            <button className="sw-button secondary" onClick={() => void saveWorkspace(true)}><Save size={15} /> Save</button>
            <button className="sw-icon-button" title="Focus mode" onClick={() => setFocusMode(true)}><Focus size={18} /></button>
          </div>
        </header>

        {view === 'write' && (
          <section className="sw-editor-area">
            <div className={`sw-editor-wrap ${workspace.settings.lineWidth === 'wide' ? 'wide' : ''}`}>
              <textarea
                ref={editorRef}
                className="sw-editor"
                value={activeDocument.content}
                onChange={event => mutateActiveDocument({ content: event.target.value })}
                onSelect={captureSelection}
                onMouseUp={captureSelection}
                onKeyUp={captureSelection}
                placeholder="Start writing. Select any passage to save it to Remember or create a reminder."
                spellCheck
                style={{ fontSize: `${workspace.settings.fontSize}px` }}
              />
              {selectedText && (
                <div className="sw-selection-tools">
                  <span>Passage selected</span>
                  <button className="sw-button secondary small" onMouseDown={event => event.preventDefault()} onClick={saveSelectionToMemory}><Lightbulb size={14} /> Remember</button>
                  <button className="sw-button secondary small" onMouseDown={event => event.preventDefault()} onClick={prepareReminder}><AlarmClock size={14} /> Remind me</button>
                  <button className="sw-icon-button small-icon" onMouseDown={event => event.preventDefault()} onClick={() => setSelectedText('')} title="Clear selection"><X size={14} /></button>
                </div>
              )}
            </div>
            <footer className="sw-statusbar">
              <span>{countWords(activeDocument.content)} words</span>
              <span>{activeDocument.content.length} characters</span>
              <span>Ctrl + S to save</span>
              <span className="sw-status-spacer" />
              <span>{workspace.documents.length} documents</span>
            </footer>
          </section>
        )}

        {view === 'remember' && (
          <section className="sw-page">
            <div className="sw-page-intro"><h2>Your long-term memory</h2><p>Save important passages from your writing. These entries are stored with your workspace on your computer.</p></div>
            {workspace.memories.length === 0 ? (
              <div className="sw-empty-state"><Brain size={30} /><h3>Nothing remembered yet</h3><p>Select a passage while writing and choose Remember.</p></div>
            ) : (
              <div className="sw-card-list">
                {workspace.memories.map(memory => (
                  <article className="sw-card" key={memory.id}>
                    <div className="sw-card-top"><span>{memory.documentTitle || 'Untitled'}</span><time>{formatDate(memory.createdAt)}</time></div>
                    <blockquote>{memory.text}</blockquote>
                    {memory.note && <p className="sw-muted">{memory.note}</p>}
                    <div className="sw-card-actions">
                      <button className="sw-text-button" onClick={() => { selectDocument(memory.documentId); setView('write') }}>Open document</button>
                      <button className="sw-icon-button danger" title="Delete memory" onClick={() => deleteMemory(memory.id)}><Trash2 size={15} /></button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {view === 'history' && (
          <section className="sw-page">
            <div className="sw-page-intro"><h2>Previous versions of {activeDocument.title}</h2><p>Snapshots are created periodically when content changes and whenever you manually save. Up to {MAX_HISTORY} versions are retained per document.</p></div>
            {activeHistory.length === 0 ? (
              <div className="sw-empty-state"><History size={30} /><h3>No versions yet</h3><p>Write something and save it. Still Write will create a recoverable snapshot.</p></div>
            ) : (
              <div className="sw-card-list">
                {activeHistory.map(version => (
                  <article className="sw-card" key={version.id}>
                    <div className="sw-card-top"><strong>{version.title || 'Untitled'}</strong><time>{formatDate(version.createdAt)}</time></div>
                    <p className="sw-history-preview">{version.content.slice(0, 320)}{version.content.length > 320 ? '…' : ''}</p>
                    <div className="sw-card-actions"><span className="sw-muted">{countWords(version.content)} words</span><button className="sw-button secondary small" onClick={() => restoreHistory(version)}><RotateCcw size={14} /> Restore version</button></div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {view === 'reminders' && (
          <section className="sw-page">
            <div className="sw-page-intro"><h2>Remind yourself later</h2><p>Reminders are saved on this computer and continue while Still Write is closed to the system tray. Choose Quit Still Write from the tray menu to stop the app.</p></div>
            {reminderText && (
              <form className="sw-card sw-reminder-form" onSubmit={createReminder}>
                <h3>New reminder from selected text</h3>
                <blockquote>{reminderText}</blockquote>
                <label>Reminder note <input value={reminderNote} onChange={event => setReminderNote(event.target.value)} placeholder="What should you remember?" /></label>
                <label>Remind me at <input type="datetime-local" value={reminderDate} onChange={event => setReminderDate(event.target.value)} required /></label>
                <div className="sw-card-actions"><button type="button" className="sw-button secondary" onClick={() => setReminderText('')}>Cancel</button><button type="submit" className="sw-button primary"><AlarmClock size={15} /> Create reminder</button></div>
              </form>
            )}
            <h3 className="sw-subheading">Upcoming</h3>
            {upcomingReminders.length === 0 ? <p className="sw-muted">No upcoming reminders.</p> : (
              <div className="sw-card-list">
                {upcomingReminders.map(reminder => <article className="sw-card" key={reminder.id}>
                  <div className="sw-card-top"><strong>{reminder.note || 'Writing reminder'}</strong><time>{formatDate(reminder.remindAt)}</time></div>
                  <blockquote>{reminder.text}</blockquote>
                  <div className="sw-card-actions"><span className="sw-muted">{reminder.documentTitle}</span><button className="sw-icon-button danger" onClick={() => deleteReminder(reminder.id)} title="Delete reminder"><Trash2 size={15} /></button></div>
                </article>)}
              </div>
            )}
            {completedReminders.length > 0 && <><h3 className="sw-subheading">Completed</h3><div className="sw-card-list">{completedReminders.map(reminder => <article className="sw-card compact" key={reminder.id}><div className="sw-card-top"><span>{reminder.note || reminder.text}</span><Check size={15} /></div><button className="sw-text-button" onClick={() => deleteReminder(reminder.id)}>Remove</button></article>)}</div></>}
          </section>
        )}

        {view === 'settings' && (
          <section className="sw-page">
            <div className="sw-page-intro"><h2>Preferences</h2><p>Adjust how Still Write behaves. Your settings are saved with your local workspace.</p></div>
            <div className="sw-settings-card">
              <div className="sw-setting-row"><div><strong>Desktop notifications</strong><p>Show reminders and focus session completion in Windows.</p></div><button className={`sw-toggle ${workspace.settings.desktopNotifications ? 'on' : ''}`} role="switch" aria-label="Desktop notifications" aria-checked={workspace.settings.desktopNotifications} onClick={() => changeSetting('desktopNotifications', !workspace.settings.desktopNotifications)}><span /></button></div>
              <div className="sw-setting-row"><div><strong>Notification sound</strong><p>Play a short sound when a desktop notification is triggered.</p></div><button className={`sw-toggle ${workspace.settings.notificationSound ? 'on' : ''}`} role="switch" aria-label="Notification sound" aria-checked={workspace.settings.notificationSound} onClick={() => changeSetting('notificationSound', !workspace.settings.notificationSound)}><span /></button></div>
              <div className="sw-setting-row"><div><strong>Notification volume</strong><p>Adjust the alert sound level.</p></div><div className="sw-volume-control"><input aria-label="Notification volume" type="range" min="0" max="1" step="0.05" value={workspace.settings.notificationVolume} disabled={!workspace.settings.notificationSound} onChange={event => changeSetting('notificationVolume', Number(event.target.value))} /><span>{Math.round(workspace.settings.notificationVolume * 100)}%</span></div></div>
              <div className="sw-setting-row"><div><strong>Test notification sound</strong><p>Play the bundled Still Write alert.</p></div><button className="sw-button secondary small" disabled={!workspace.settings.notificationSound} onClick={() => void testNotificationSound()}>Test sound</button></div>
              <div className="sw-setting-row"><div><strong>Automatic saving</strong><p>Save edits after a short pause while writing.</p></div><button className={`sw-toggle ${workspace.settings.autosave ? 'on' : ''}`} role="switch" aria-checked={workspace.settings.autosave} onClick={() => changeSetting('autosave', !workspace.settings.autosave)}><span /></button></div>
              <div className="sw-setting-row"><div><strong>Appearance</strong><p>Choose your preferred workspace theme.</p></div><select value={workspace.settings.theme} onChange={event => changeSetting('theme', event.target.value as ThemeMode)}><option value="dark">Dark</option><option value="light">Light</option></select></div>
              <div className="sw-setting-row">
                <div>
                  <strong>Focus session length</strong>
                  <p>Set any whole number from 1 to 240 minutes.</p>
                </div>
                <div className="sw-duration-control">
                  <input
                    aria-label="Focus session length in minutes"
                    type="number"
                    min={1}
                    max={240}
                    step={1}
                    value={focusMinutesInput}
                    onChange={event => setFocusMinutesInput(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Enter') applyFocusDuration()
                    }}
                  />
                  <span>min</span>
                  <button className="sw-button secondary small" onClick={applyFocusDuration}>Apply</button>
                </div>
              </div>
              <div className="sw-setting-row"><div><strong>Editor text size</strong><p>Choose a comfortable writing size.</p></div><select value={workspace.settings.fontSize} onChange={event => changeSetting('fontSize', Number(event.target.value))}><option value={16}>16 px</option><option value={18}>18 px</option><option value={20}>20 px</option><option value={22}>22 px</option></select></div>
              <div className="sw-setting-row"><div><strong>Editor width</strong><p>Choose a narrower or wider writing column.</p></div><select value={workspace.settings.lineWidth} onChange={event => changeSetting('lineWidth', event.target.value as 'comfortable' | 'wide')}><option value="comfortable">Comfortable</option><option value="wide">Wide</option></select></div>
              <div className="sw-setting-row"><div><strong>Storage location</strong><p>{window.stillWrite ? 'Saved as a data file in this app’s user-data folder, with a previous-file backup.' : 'Browser preview storage is being used. Run inside Electron for disk-backed storage.'}</p></div><span className="sw-storage-badge">{window.stillWrite ? 'On this device' : 'Preview'}</span></div>
            </div>
          </section>
        )}

        <div className="sw-focus-controls">
          <div className="sw-focus-label"><Focus size={16} /><span>Focus timer</span><strong>{formatClock(remainingSeconds)}</strong></div>
          <div className="sw-focus-actions">
            {timerEndAt === null
              ? <button className="sw-button primary small" onClick={() => void startTimer()}>{remainingSeconds > 0 && remainingSeconds < workspace.settings.focusMinutes * 60 ? 'Resume' : 'Start'}</button>
              : <button className="sw-button secondary small" onClick={pauseTimer}>Pause</button>}
            <button className="sw-icon-button" onClick={resetTimer} title="Reset timer"><RotateCcw size={15} /></button>
            <button className="sw-icon-button" onClick={() => setFocusMode(!focusMode)} title={focusMode ? 'Exit focus mode' : 'Enter focus mode'}><Focus size={15} /></button>
          </div>
        </div>
      </main>

      {toast && <div className="sw-toast" role="status"><CheckCircle2 size={17} />{toast}<button onClick={() => setToast('')}><X size={15} /></button></div>}
      {pendingMemoryText !== null && <div className="sw-dialog-backdrop"><section className="sw-dialog" role="dialog" aria-modal="true" aria-labelledby="sw-memory-dialog-title"><h2 id="sw-memory-dialog-title">Save to Remember</h2><p className="sw-dialog-hint">This passage will be saved with the current document.</p><blockquote>{pendingMemoryText}</blockquote><label htmlFor="sw-memory-note">Optional note</label><textarea id="sw-memory-note" value={memoryNoteDraft} onChange={event => setMemoryNoteDraft(event.target.value)} placeholder="Add a note to help you remember why this matters." autoFocus /><div className="sw-dialog-actions"><button className="sw-button secondary" onClick={() => setPendingMemoryText(null)}>Cancel</button><button className="sw-button primary" onClick={confirmSaveMemory}><Lightbulb size={15} /> Save memory</button></div></section></div>}
      {activeAlert && <section className="sw-alarm-alert" role="alertdialog" aria-label="Reminder alarm"><div className="sw-alarm-icon"><AlarmClock size={20} /></div><div className="sw-alarm-copy"><strong>{activeAlert.title}</strong><p>{activeAlert.body}</p><small>{workspace.settings.notificationSound ? 'Sound will continue until you stop the alarm.' : 'Alert stays visible until you dismiss it.'}</small></div><button className="sw-button primary" onClick={() => dismissAlarm(activeAlert.id)}>Stop alarm</button></section>}
    </div>
  )
}
