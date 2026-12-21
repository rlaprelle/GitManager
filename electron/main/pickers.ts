import type { OpenDialogOptions } from 'electron'
import type { ChooseFile, ChooseFolder } from './library/RepositoryLibrary'

/** What the user did in a native picker. */
export interface OpenDialogAnswer {
  canceled: boolean
  filePaths: string[]
}

/** The part of Electron's `dialog` the pickers use. `Window` is the app's own window type. */
export interface OpenDialog<Window> {
  showOpenDialog(window: Window, options: OpenDialogOptions): Promise<OpenDialogAnswer>
  showOpenDialog(options: OpenDialogOptions): Promise<OpenDialogAnswer>
}

export interface Pickers {
  chooseFolder: ChooseFolder
  chooseFile: ChooseFile
}

/**
 * The native folder and file pickers, shown over the app window when there is one. Each answers
 * the chosen path, or null when the user cancels.
 *
 * `dialog.showOpenDialog` is looked up on every call, never kept: the e2e suite replaces it.
 */
export function nativePickers<Window>(dialog: OpenDialog<Window>, appWindow: () => Window | undefined): Pickers {
  const pick = async (options: OpenDialogOptions): Promise<string | null> => {
    const window = appWindow()
    const answer = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return answer.canceled ? null : (answer.filePaths[0] ?? null)
  }
  return {
    chooseFolder: (title) => pick({ title, properties: ['openDirectory', 'createDirectory'] }),
    chooseFile: () => pick({ title: 'Choose a file to compare', properties: ['openFile'] }),
  }
}
