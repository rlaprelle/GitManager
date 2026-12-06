// `node scripts/compare-runs.ts <before> <after>` says what a change to the test suites lost: tests
// and covered lines (README, "Checking that a change to the tests loses nothing"). How it is worked
// out is in compareRuns.ts; this file only supplies the files, the paths and the exit code.

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { compareRecordedRuns } from './compareRuns.ts'

const read = (folder: string, file: string) => readFileSync(join(folder, file), 'utf8')

const { report, exitCode } = compareRecordedRuns(read, process.argv[2], process.argv[3], (path) => relative(process.cwd(), path))
console.log(report)
process.exitCode = exitCode
