// `git tag --list "v*" | node scripts/next-version.ts <patch|minor|major>` prints the next release's
// version (release.yml). How it is worked out is in nextVersion.ts; this file only supplies the inputs.

import { readFileSync } from 'node:fs'
import { releaseVersion } from './nextVersion.ts'

console.log(releaseVersion(process.argv[2], readFileSync(0, 'utf8')))
