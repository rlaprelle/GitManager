// The main process's entry: hands the real Electron to startApp, which holds everything that can
// be tested without it. Only what must come from here stays: Electron itself, the updater, and
// where the built files are (paths are relative to this file once built, out/main/index.js).
import { fileURLToPath } from 'node:url'
import { BrowserWindow, Menu, app, dialog, ipcMain, shell } from 'electron'
import electronUpdater from 'electron-updater'
import windowIcon from '../../build/icon.ico?asset'
import { startApp } from './startApp'

startApp<BrowserWindow>(
  { app, BrowserWindow, Menu, dialog, ipcMain, shell },
  {
    env: process.env,
    files: {
      preloadPath: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      rendererHtmlPath: fileURLToPath(new URL('../renderer/desktop.html', import.meta.url)),
      icon: windowIcon,
    },
    // electron-updater is CommonJS: its autoUpdater is reached through the default export under ESM.
    autoUpdater: () => electronUpdater.autoUpdater,
  },
)
