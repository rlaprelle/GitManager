// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { type OpenDialogAnswer, nativePickers } from '../pickers'

/** The app's window, as far as a picker cares: something to show over. */
const APP_WINDOW = { title: 'Git Manager' }
type AppWindow = typeof APP_WINDOW

/** Stands in for Electron's dialog: every picker closes with `answer`. */
function fakeDialog(answer: OpenDialogAnswer) {
  return { showOpenDialog: vi.fn(async (..._args: unknown[]) => answer) }
}

const chose = (...filePaths: string[]): OpenDialogAnswer => ({ canceled: false, filePaths })
const CANCELLED: OpenDialogAnswer = { canceled: true, filePaths: [] }

describe('nativePickers', () => {
  it('asks for a folder over the app window, under the caller’s title, letting the user make a new one', async () => {
    const dialog = fakeDialog(chose('C:\\dev\\api'))
    const { chooseFolder } = nativePickers<AppWindow>(dialog, () => APP_WINDOW)
    expect(await chooseFolder('Add repository')).toBe('C:\\dev\\api')
    expect(dialog.showOpenDialog).toHaveBeenCalledWith(APP_WINDOW, {
      title: 'Add repository',
      properties: ['openDirectory', 'createDirectory'],
    })
  })

  it('asks for a file to compare over the app window', async () => {
    const dialog = fakeDialog(chose('C:\\notes\\left.txt'))
    const { chooseFile } = nativePickers<AppWindow>(dialog, () => APP_WINDOW)
    expect(await chooseFile()).toBe('C:\\notes\\left.txt')
    expect(dialog.showOpenDialog).toHaveBeenCalledWith(APP_WINDOW, { title: 'Choose a file to compare', properties: ['openFile'] })
  })

  it('still asks when the app has no window to show the picker over', async () => {
    const dialog = fakeDialog(chose('C:\\dev\\api'))
    const { chooseFolder } = nativePickers<AppWindow>(dialog, () => undefined)
    expect(await chooseFolder('Add repository')).toBe('C:\\dev\\api')
    expect(dialog.showOpenDialog).toHaveBeenCalledWith({ title: 'Add repository', properties: ['openDirectory', 'createDirectory'] })
  })

  it('answers null when the user cancels, or closes the picker with nothing chosen', async () => {
    const cancelled = nativePickers<AppWindow>(fakeDialog(CANCELLED), () => APP_WINDOW)
    expect(await cancelled.chooseFolder('Add repository')).toBeNull()
    expect(await cancelled.chooseFile()).toBeNull()
    const nothingChosen = nativePickers<AppWindow>(fakeDialog(chose()), () => APP_WINDOW)
    expect(await nothingChosen.chooseFile()).toBeNull()
  })

  it('uses whichever showOpenDialog the dialog has when asked, so the e2e suite can replace it after start-up', async () => {
    const dialog = fakeDialog(chose('C:\\real'))
    const { chooseFolder } = nativePickers<AppWindow>(dialog, () => APP_WINDOW)
    dialog.showOpenDialog = vi.fn(async () => chose('C:\\from-the-test'))
    expect(await chooseFolder('Add repository')).toBe('C:\\from-the-test')
  })
})
