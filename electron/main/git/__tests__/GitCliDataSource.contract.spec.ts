// @vitest-environment node
import { describeContractGroups } from '../../../../src/services/__tests__/gitDataSourceContract'
import { READING_CONTRACT_GROUPS, realGitSubjects, useRealGit } from './realGit'

// The GitDataSource contract on real git: the groups of rules that read, clone, check out and create
// branches. The groups that change branches, merge and talk to a remote are in GitCliDataSource.contractChanges.spec.ts.
useRealGit()

describeContractGroups('GitCliDataSource', realGitSubjects, READING_CONTRACT_GROUPS)
