// @vitest-environment node
import { ALL_CONTRACT_GROUPS, describeContractGroups } from '../../../../src/services/__tests__/gitDataSourceContract'
import { READING_CONTRACT_GROUPS, realGitSubjects, useRealGit } from './realGit'

// The GitDataSource contract on real git: every group of rules GitCliDataSource.contract.spec.ts doesn’t run
// (merging, deleting branches, fetch, pull and push, and any group added later).
useRealGit()

describeContractGroups(
  'GitCliDataSource',
  realGitSubjects,
  ALL_CONTRACT_GROUPS.filter((group) => !READING_CONTRACT_GROUPS.includes(group)),
)
