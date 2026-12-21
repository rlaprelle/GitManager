// @vitest-environment node
import { describeContractGroups } from '../../../../src/services/__tests__/gitDataSourceContract'
import { ON_EVERY_HOST, READING_CONTRACT_GROUPS, fixtures, realGitSubjects, useMadeUpHost, useRealGit } from './realGit'

// The GitDataSource contract on real git again, with repositories on a made-up second host (madeUpHost.ts) beside
// this computer's own: the empty and detached fixtures stay here, and every other repository is the other host's. The
// groups that change branches, merge and talk to a remote are in GitCliDataSource.elsewhereChanges.spec.ts.
useRealGit()
useMadeUpHost((path) => path !== fixtures.empty && path !== fixtures.detached)

describeContractGroups('GitCliDataSource on two hosts', realGitSubjects, READING_CONTRACT_GROUPS.filter(ON_EVERY_HOST))
