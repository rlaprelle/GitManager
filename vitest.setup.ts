import { beforeEach } from 'vitest'

// The app remembers things in localStorage (the repository opened last, the diff view, half-written messages), and
// the tests of one file share a page. Each starts with nothing remembered, as a new user would, so that none depends
// on what the one before it left. Specs that run under Node (`@vitest-environment node`) have no page.
beforeEach(() => {
  if (typeof document !== 'undefined') localStorage.clear()
})
