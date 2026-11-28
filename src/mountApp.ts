import { type App as VueApp, createApp } from 'vue'
// Fonts ship with the app (the desktop build must work offline); one variable file covers every weight.
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './style.css'
import App from './App.vue'
import GitRequired from './components/GitRequired.vue'
import type { GitDataSource, RepositoryOperation } from './services/GitDataSource'
import type { GitStatus, UpdateSource } from './types/bridge'

// Shared by the two entry points: main.ts (browser, sample data) and desktop.ts (installed git).

export interface AppOptions {
  source: GitDataSource
  comparePaths: { left: string; right: string }
  /** The operations that change a repository this host offers; the others' buttons are hidden. */
  operations: readonly RepositoryOperation[]
  /** Desktop only: the installed app's updates. */
  updates?: UpdateSource
  /** Desktop only: a file picker, so Compare can take any file on disk. */
  canChooseFiles?: boolean
}

/** The element both pages (index.html and desktop.html) give the app. */
const APP_ELEMENT = '#app'

/** Shows the app on the page. The mounted app is returned so that whoever mounted it can take it down again (tests do). */
export function mountApp(options: AppOptions): VueApp {
  const app = createApp(App, { ...options })
  app.mount(APP_ELEMENT)
  return app
}

/** Shows, instead of the app, what is wrong with the installed git. */
export function mountGitRequired(status: Exclude<GitStatus, { state: 'ready' }>): VueApp {
  const app = createApp(GitRequired, { status })
  app.mount(APP_ELEMENT)
  return app
}
