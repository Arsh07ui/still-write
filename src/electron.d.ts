import type { WorkspaceData, SaveResult, NotificationPayload, NotificationResult } from './types'

declare global {
  interface Window {
    stillWrite?: {
      platform: 'electron'
      loadWorkspace: () => Promise<WorkspaceData | null>
      saveWorkspace: (workspace: WorkspaceData) => Promise<SaveResult>
      exportText: (payload: { fileName: string; content: string }) => Promise<{ canceled: boolean; filePath?: string }>
      showNotification: (payload: NotificationPayload) => Promise<NotificationResult>
      onNotification: (callback: (payload: NotificationPayload) => void) => () => void
      onNotificationDismissed: (callback: (payload: NotificationPayload) => void) => () => void
    }
  }
}

export {}
