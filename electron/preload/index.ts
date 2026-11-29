// Runs sandboxed: only `electron` can be required, and it must be bundled as
// CommonJS (Electron has no ESM loader for sandboxed preloads). The bridge itself is in
// bridge.ts, bundled into this file, so it can be tested without Electron.
import { contextBridge, ipcRenderer } from 'electron'
import { createBridge } from './bridge'

contextBridge.exposeInMainWorld('gitManager', createBridge(ipcRenderer))
