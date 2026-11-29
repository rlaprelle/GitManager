// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { IndexHtmlTransformContext } from 'vite'
import { BUILD_POLICY, DEV_POLICY, contentSecurityPolicy, serializePolicy } from '../contentSecurityPolicy'

/** Runs the plugin's index.html hook as Vite does: with a dev server while developing, without one in a build. */
function tagsFor(mode: 'dev' | 'build') {
  const hook = contentSecurityPolicy().transformIndexHtml
  if (typeof hook !== 'function') throw new Error('expected transformIndexHtml to be a plain hook')
  const context = { path: '/index.html', filename: 'index.html', ...(mode === 'dev' ? { server: {} } : {}) }
  return hook.call({} as never, '<html></html>', context as IndexHtmlTransformContext)
}

const policyTag = (content: string) => [
  { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content }, injectTo: 'head-prepend' },
]

describe('the build policy', () => {
  it('allows nothing by default, and only the app’s own files for what it does load', () => {
    expect(BUILD_POLICY['default-src']).toEqual(["'none'"])
    for (const directive of ['script-src', 'style-src', 'font-src', 'img-src', 'connect-src']) {
      expect(BUILD_POLICY[directive], directive).toEqual(["'self'"])
    }
  })

  it('closes the two directives that don’t fall back to default-src', () => {
    expect(BUILD_POLICY['base-uri']).toEqual(["'none'"])
    expect(BUILD_POLICY['form-action']).toEqual(["'none'"])
  })

  it('has no unsafe-inline, no unsafe-eval and no outside host anywhere', () => {
    const sources = Object.values(BUILD_POLICY).flat()
    expect(sources.filter((source) => source !== "'self'" && source !== "'none'")).toEqual([])
  })
})

describe('the dev policy', () => {
  it('differs from the build’s only in letting Vite inject styles inline', () => {
    expect(DEV_POLICY).toEqual({ ...BUILD_POLICY, 'style-src': ["'self'", "'unsafe-inline'"] })
    expect(DEV_POLICY['script-src']).toEqual(["'self'"])
  })
})

describe('serializePolicy', () => {
  it('writes each directive with its sources, separated by semicolons', () => {
    expect(serializePolicy({ 'default-src': ["'none'"], 'style-src': ["'self'", "'unsafe-inline'"] })).toBe(
      "default-src 'none'; style-src 'self' 'unsafe-inline'",
    )
  })
})

describe('the contentSecurityPolicy plugin', () => {
  it('puts the strict policy first in <head> of a built page, ahead of every script and stylesheet', () => {
    expect(tagsFor('build')).toEqual(policyTag(serializePolicy(BUILD_POLICY)))
  })

  it('puts the dev policy there on the dev server', () => {
    expect(tagsFor('dev')).toEqual(policyTag(serializePolicy(DEV_POLICY)))
  })
})
