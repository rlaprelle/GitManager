// `npm run test:affected [-- <base>]` runs the tests a change since the branch left `base` (origin/dev unless
// named) can affect, saying why. How they are chosen is in affectedTests.ts; this file only supplies git,
// the folders, the console and a shell.

import { execFileSync, spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { runAffectedTests } from './affectedTests.ts'

process.exitCode = runAffectedTests(
  {
    git: (args) => execFileSync('git', args, { encoding: 'utf8' }),
    filesIn: (folder) => readdirSync(folder),
    print: (text) => console.log(text),
    run: (command) => spawnSync(command, { shell: true, stdio: 'inherit' }).status,
  },
  process.argv[2],
)
