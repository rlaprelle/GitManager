// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

// Git code reaches git, files and temporary files only through its folder's host (`GitHost.ts`), so that another host
// is one more file. This fails when a file of it starts a process or opens a file any other way, so later work can't
// undo that unnoticed. What a host is made of is in host/, which is left out.

const GIT_CODE = join(__dirname, '..', '..')
const HOST_FOLDER = join(GIT_CODE, 'host')

/** Node's modules for processes, files and this computer's own folders. */
const MACHINE_MODULES = /^(node:)?(fs|fs\/promises|os|child_process)$/

/** What host/ exports that runs git, stops it or signs in on this computer, bypassing the folder's host. */
const LAUNCHERS = ['runGit', 'runGitBytes', 'STOPPING', 'stopProcessTree', 'networkAccessOf', 'askpassFinder', 'thisComputer', 'NODE_FILES']

function sourceFilesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' || path === HOST_FOLDER ? [] : sourceFilesUnder(path)
    return entry.name.endsWith('.ts') ? [path] : []
  })
}

/** A module's specifier, in either kind of quote. */
const SPECIFIER = String.raw`(?:'([^']+)'|"([^"]+)")`
/** `import … from`, `export … from`, and `import 'module'` (no names: only what loading it does). */
const IMPORT = new RegExp(String.raw`\b(?:(import|export)\s+(type\s+)?([^'";]*?)\s+from\s+${SPECIFIER}|import\s+${SPECIFIER})`, 'g')

/**
 * Each import or re-export of a module: its specifier, the names it brings in that aren't types alone ('*' for
 * all of them), and whether it is all types.
 */
function importsOf(source: string): { from: string; names: string[]; typeOnly: boolean }[] {
  return [...source.matchAll(IMPORT)].map((found) => {
    const from = found[4] ?? found[5] ?? found[6] ?? found[7]!
    const typeOnly = found[2] !== undefined
    return { from, names: typeOnly ? [] : namesIn(found[3] ?? ''), typeOnly }
  })
}

/** The names an import clause brings in (`a, { b, type C, d as e }`, `* as f`, `*`), without the types. */
function namesIn(clause: string): string[] {
  if (/(^|,)\s*\*/.test(clause)) return ['*']
  const braces = /\{([^}]*)\}/.exec(clause)?.[1] ?? ''
  return braces
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '' && !name.startsWith('type '))
    .map((name) => name.split(/\s+as\s+/)[0]!)
}

/** What in `source` reaches a process or a file without the host, said for the failure. */
export function bypassesIn(source: string): string[] {
  const found: string[] = []
  for (const { from, names, typeOnly } of importsOf(source)) {
    if (MACHINE_MODULES.test(from) && !typeOnly) found.push(`imports ${from}`)
    if (/(^|\/)host\//.test(from)) {
      if (names.includes('*')) found.push(`imports everything from ${from}`)
      for (const name of names.filter((name) => LAUNCHERS.includes(name))) found.push(`imports ${name} from ${from}`)
    }
  }
  if (/\brequire\s*\(|\bimport\s*\(|\bgetBuiltinModule\b/.test(source)) found.push('loads a module at run time')
  if (/\bprocess\.cwd\(\)|\bexecFile\b|\bspawn\b/.test(source)) found.push('names a process of its own')
  return found
}

describe('git code and the host', () => {
  it('finds what bypasses a host, however it is written', () => {
    expect(bypassesIn("import { readFile } from 'node:fs/promises'")).toEqual(['imports node:fs/promises'])
    expect(bypassesIn("import { tmpdir } from 'os'")).toEqual(['imports os'])
    expect(bypassesIn("import * as child from 'node:child_process'")).toEqual(['imports node:child_process'])
    expect(bypassesIn("import { GitError, runGit } from './host/runGit'")).toEqual(['imports runGit from ./host/runGit'])
    expect(bypassesIn("import {\n  type GitFolder,\n  runGitBytes as bytes,\n} from '../host/runGit'")).toEqual([
      'imports runGitBytes from ../host/runGit',
    ])
    expect(bypassesIn("const fs = await import('node:fs')")).toEqual(['loads a module at run time'])
    expect(bypassesIn('runGitIn(folder, ["status"], { cwd: process.cwd() })')).toEqual(['names a process of its own'])
  })

  it('finds a bypass in any way of writing an import or a re-export', () => {
    expect(bypassesIn('import { readFile } from "node:fs"')).toEqual(['imports node:fs'])
    expect(bypassesIn("import fs, { stat } from 'node:fs'")).toEqual(['imports node:fs'])
    expect(bypassesIn("import 'node:child_process'")).toEqual(['imports node:child_process'])
    expect(bypassesIn("import * as launcher from './host/runGit'")).toEqual(['imports everything from ./host/runGit'])
    expect(bypassesIn("export { runGit } from './host/runGit'")).toEqual(['imports runGit from ./host/runGit'])
    expect(bypassesIn("export * from 'node:fs/promises'")).toEqual(['imports node:fs/promises'])
    expect(bypassesIn("const fs = await import ('node:fs')")).toEqual(['loads a module at run time'])
    expect(bypassesIn("const fs = process.getBuiltinModule('node:fs')")).toEqual(['loads a module at run time'])
  })

  it('finds what stops git or signs in on this computer, imported from host/', () => {
    expect(bypassesIn("import { STOPPING } from './host/runGit'")).toEqual(['imports STOPPING from ./host/runGit'])
    expect(bypassesIn("import { networkAccessOf } from './host/network'")).toEqual(['imports networkAccessOf from ./host/network'])
    expect(bypassesIn("import { askpassFinder } from '../host/network'")).toEqual(['imports askpassFinder from ../host/network'])
  })

  it('lets git code use types, errors and its folder’s host from host/', () => {
    expect(bypassesIn("import { type GitFolder, runGitIn } from './host/GitHost'")).toEqual([])
    expect(bypassesIn("import { GitError, type RunGitOptions } from '../host/runGit'")).toEqual([])
    expect(bypassesIn("import type { Dirent } from 'node:fs'")).toEqual([])
  })

  it('has no file of git code that starts a process or opens a file without its folder’s host', () => {
    const bypassing = sourceFilesUnder(GIT_CODE).flatMap((path) =>
      bypassesIn(readFileSync(path, 'utf8')).map((what) => `${relative(GIT_CODE, path).split(sep).join('/')} ${what}`),
    )
    expect(bypassing).toEqual([])
  })
})
