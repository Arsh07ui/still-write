# Still Write

Still Write is an offline-first desktop writing app built with React, TypeScript, Vite, and Electron. It keeps writing, reminders, and workspace data on the local computer, with a distraction-light interface and no AI features or account requirement.

## Features

- Multiple writing documents with search, autosave, export, and recoverable history
- Remember selected passages with optional notes
- Date and time reminders with native desktop notifications
- Focus timer, focus mode, dark and light themes
- Notification sound, volume, and test controls
- Local JSON workspace with a previous-save backup

## Requirements

- Windows 10 or later, 64-bit
- Node.js 20.19 or later
- npm

## Run in development

```powershell
npm install
npm run dev
```

This starts Vite and the Electron desktop application. Running only Vite uses browser `localStorage` for preview instead of the Electron workspace file.

## Build

```powershell
npm run build
npm run dist:win
```

The Windows installer is written to `release/`.

## Data and notifications

In Electron, workspace data is stored as `still-write-data.json` in Electron's `userData` directory, alongside a previous-save backup. The browser preview uses `localStorage` instead.

Closing the window hides Still Write to the system tray. The app stays running there, and its main process checks saved reminders about every 10 seconds. Choosing **Quit Still Write** from the tray stops reminder checks. Due reminders are checked when the app next starts, but they are not delivered at the exact time while the app process is fully stopped or the computer is off.

## Architecture

- `src/` contains the React interface, workspace logic, TypeScript data types, and styles.
- `electron/main.cjs` creates the desktop window, tray menu, reminder scheduler, and native notifications.
- `electron/preload.cjs` exposes a small, isolated API to the renderer using `contextBridge` and IPC.
- `electron/storage.cjs` handles workspace reads and writes, backups, and document export.
- The Electron window uses context isolation, a sandboxed preload, and `nodeIntegration: false`.

## Current scope

This is a local desktop writing application. It has no cloud sync, accounts, or AI integration. The focus timer and tray reminder checks require the app process to remain running. The project currently has a TypeScript/production build check but no automated test suite.
