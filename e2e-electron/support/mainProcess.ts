import type { ElectronApplication, Page } from '@playwright/test'

// What the app's main process does, kept from the moment it is launched, to be read when something takes too long. A
// page can only show that nothing came; whether git was slow, never answered, or was never started is known only there.

/** How long main may take to say what it did: one that is stuck can't, and that is an answer too. */
const ANSWER_LIMIT_MS = 3_000

/** How long the app may take to draw anything: it draws nothing until git has answered once (`src/desktop.ts`). */
const FIRST_DRAWING_LIMIT_MS = 20_000

/** An app that draws later than this is said to have, even when the test passes: it usually takes a fifth of a second. */
const SLOW_DRAWING_MS = 3_000

/** The git commands said at most: the last ones, as what is wrong is at the end. */
const COMMANDS_SAID = 30

/** Main has finished what it was doing when no git has run for this long: one reading starts the next within a few ms. */
const AT_REST_MS = 300

/** How long it may take to get there. */
const AT_REST_LIMIT_MS = 15_000

interface MainProcessDiary {
  started: number
  /** The longest the process did nothing else at all, as while Windows starts a program for it. */
  longestStallMs: number
  commands: { command: string; startedMs: number; endedMs: number | null }[]
}

type WithDiary = typeof globalThis & { diary: MainProcessDiary }

/** Keeps a diary in an app that has just been launched, before it has started its first git. */
export async function watchMainProcess(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const diary: MainProcessDiary = { started: Date.now(), longestStallMs: 0, commands: [] }
    ;(globalThis as WithDiary).diary = diary
    const every = 50
    let last = Date.now()
    setInterval(() => {
      diary.longestStallMs = Math.max(diary.longestStallMs, Date.now() - last - every)
      last = Date.now()
    }, every).unref()
    process.getBuiltinModule('node:diagnostics_channel').subscribe('child_process', (message) => {
      const child = (message as { process: import('node:child_process').ChildProcess }).process
      const entry: MainProcessDiary['commands'][number] = { command: '', startedMs: Date.now() - diary.started, endedMs: null }
      diary.commands.push(entry)
      // Told of before it is started, when it has no arguments yet. The settings every git gets say nothing.
      setImmediate(() => (entry.command = child.spawnargs.join(' ').replace(/ -c \S+/g, '')))
      // One that couldn't be started has an error, and no exit.
      for (const end of ['exit', 'error']) child.once(end, () => (entry.endedMs ??= Date.now() - diary.started))
    })
  })
}

/**
 * Waits until main runs no git. Windows refuses to delete a folder a program is running in, so a test that takes away one
 * the app has just read waits for this first: what is on screen can come before the last of the reading.
 */
export async function gitAtRest(app: ElectronApplication): Promise<void> {
  const quietFor = () =>
    app.evaluate(() => {
      const { started, commands } = (globalThis as WithDiary).diary
      if (commands.some(({ endedMs }) => endedMs === null)) return 0
      return Date.now() - started - Math.max(0, ...commands.map(({ endedMs }) => endedMs!))
    })
  const from = Date.now()
  while ((await quietFor()) < AT_REST_MS) {
    if (Date.now() - from > AT_REST_LIMIT_MS) throw new Error(`The app was still running git after ${AT_REST_LIMIT_MS} ms.\n${await whatMainDid(app)}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** What main did since it was launched, in lines. */
export async function whatMainDid(app: ElectronApplication): Promise<string> {
  const limit = new Promise<null>((resolve) => setTimeout(resolve, ANSWER_LIMIT_MS, null).unref())
  const said = app.evaluate(() => ({ ...(globalThis as WithDiary).diary, now: Date.now() })).catch((error: Error) => error.message)
  const diary = await Promise.race([said, limit])
  if (diary === null) return `The main process didn’t answer within ${ANSWER_LIMIT_MS} ms: it is stuck.`
  if (typeof diary === 'string') return `The main process couldn’t be asked: ${diary}`
  return [
    `The main process, ${diary.now - diary.started} ms after its launch. Its longest stall: ${diary.longestStallMs} ms.`,
    `It started ${diary.commands.length} programs${diary.commands.length > COMMANDS_SAID ? `, the last ${COMMANDS_SAID} of them` : ''}:`,
    ...diary.commands.slice(-COMMANDS_SAID).map(({ command, startedMs, endedMs }) => `  ${startedMs}–${endedMs ?? 'still running'} ms  ${command}`),
  ].join('\n')
}

/**
 * Waits until the app has drawn something, so that a test's own waits are for what it is about, not also for starting
 * git the first time. One that never draws fails here, saying what main was doing.
 */
export async function firstDrawing(app: ElectronApplication, window: Page): Promise<void> {
  const from = Date.now()
  const drawn = window.locator('#app > *').first().waitFor({ state: 'attached', timeout: FIRST_DRAWING_LIMIT_MS })
  await drawn.catch(async () => {
    throw new Error(`The app had drawn nothing ${FIRST_DRAWING_LIMIT_MS} ms after its window opened.\n${await whatMainDid(app)}`)
  })
  const took = Date.now() - from
  if (took > SLOW_DRAWING_MS) console.warn(`[slow start] The app drew nothing for ${took} ms.\n${await whatMainDid(app)}`)
}
