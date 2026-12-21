// @vitest-environment node
import { ALL_CONTRACT_GROUPS, describeContractGroups } from '../../../../src/services/__tests__/gitDataSourceContract'
import { ON_EVERY_HOST, READING_CONTRACT_GROUPS, realGitSubjects, useMadeUpHost, useRealGit } from './realGit'

// The GitDataSource contract's other groups (see GitCliDataSource.elsewhere.spec.ts), each on a repository of a made-up
// second host's.
useRealGit()
useMadeUpHost(() => true)

describeContractGroups(
  'GitCliDataSource on two hosts',
  realGitSubjects,
  ALL_CONTRACT_GROUPS.filter((group) => !READING_CONTRACT_GROUPS.includes(group)).filter(ON_EVERY_HOST),
)
