import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { NetworkAccess, RunGitOptions } from './runGit'

/**
 * A transfer that moves less than 1000 bytes a second for a whole minute has stalled; git gives
 * up on it. A slow transfer that keeps moving is never cut off. (HTTPS only: ssh has its own.)
 */
export const STALL_SETTINGS = ['-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=60']

/**
 * ssh with the same idea: 20 s to connect, and a connection that answers no keepalive for a
 * minute (four missed, 15 s apart) is dropped.
 */
export const SSH_WITH_TIMEOUTS = 'ssh -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4'

/**
 * How commands that talk to a remote run (fetch, pull, push, clone, deleting a remote branch).
 * Unlike in other commands, git may sign in: Git Credential Manager
 * shows its own window for HTTPS (it isn't told GCM_INTERACTIVE=never), and git and ssh ask
 * for passwords, passphrases and unknown host keys through `askpass`, a small window. With
 * SSH_ASKPASS_REQUIRE=force ssh uses it although it has no terminal. A terminal prompt stays
 * off (GIT_TERMINAL_PROMPT=0): nobody would see it.
 *
 * ssh gets timeouts only when the user hasn't chosen their own ssh command, which always wins.
 */
export function networkAccess(askpass: string | null, ownSshCommand: boolean): NetworkAccess {
  const prompts: Record<string, string> = askpass
    ? { GIT_ASKPASS: askpass, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force' }
    : {}
  return {
    env: { ...prompts, ...(ownSshCommand ? {} : { GIT_SSH_COMMAND: SSH_WITH_TIMEOUTS }) },
    settings: STALL_SETTINGS,
  }
}

/** Why ssh may not ask: with it, ssh fails where it would have asked, and says the same as when nobody answers. */
const NEVER_ASK = '-o BatchMode=yes'

/**
 * How fetching every repository first tries each remote: with whatever git and ssh can use without asking (saved
 * credentials, an ssh agent, an unlocked key), and with no window whatever the user's settings say.
 *
 * - Git Credential Manager is told to stay hidden, as in every command that doesn't use the network.
 * - Git's own askpass is empty, which also keeps git from `core.askPass` and from SSH_ASKPASS, its other two choices.
 * - ssh is given a program that can't answer (`false`) to ask with, and is forced to use it, since it would otherwise
 *   ask on a console nobody sees and wait there. That holds for the user's own ssh command too, which is left as it is;
 *   the app's own never gets as far as asking (BatchMode). For TortoiseGit's plink, git adds `-batch` itself.
 */
export function quietNetworkAccess(ownSshCommand: boolean): NetworkAccess {
  return {
    env: {
      GCM_INTERACTIVE: 'never',
      GIT_ASKPASS: '',
      SSH_ASKPASS: 'false',
      SSH_ASKPASS_REQUIRE: 'force',
      ...(ownSshCommand ? {} : { GIT_SSH_COMMAND: `${SSH_WITH_TIMEOUTS} ${NEVER_ASK}` }),
    },
    settings: STALL_SETTINGS,
  }
}

/** Whether the user picked the ssh git runs: GIT_SSH or GIT_SSH_COMMAND, or core.sshCommand (`configured`). */
export function hasOwnSshCommand(env: NodeJS.ProcessEnv, configured: string): boolean {
  return Boolean(env.GIT_SSH?.trim() || env.GIT_SSH_COMMAND?.trim() || configured.trim())
}

/**
 * Git for Windows' sign-in window, beside git itself: `git --exec-path` is
 * <install>\mingw64\libexec\git-core, and the window is <install>\mingw64\bin\git-askpass.exe.
 * Git for Windows' own shell uses the same program for SSH_ASKPASS.
 */
export function askpassBeside(execPath: string): string {
  return join(execPath.trim(), '..', '..', 'bin', 'git-askpass.exe')
}

/** Answers where git-askpass.exe is; null when this git has none (git and ssh then can't ask). */
export type FindAskpass = (folder: string) => Promise<string | null>

/**
 * Makes a lookup of git-askpass.exe that asks git only once, and remembers the answer for every
 * repository: the installed git is the same for all of them. A lookup that failed (git didn't run)
 * isn't remembered, so the next call tries again. `execPathOf` is what `git --exec-path` prints.
 */
export function askpassFinder(execPathOf: (folder: string) => Promise<string>): FindAskpass {
  let lookup: Promise<string | null> | null = null
  return (folder) => {
    lookup ??= execPathOf(folder)
      .then(askpassFileBeside)
      .catch(() => {
        lookup = null
        return null
      })
    return lookup
  }
}

/** The path of the sign-in window beside `execPath`, when a file is really there. */
async function askpassFileBeside(execPath: string): Promise<string | null> {
  const askpass = askpassBeside(execPath)
  const found = await stat(askpass).catch(() => null)
  return found?.isFile() ? askpass : null
}

/** Runs git in a folder, for the two questions signing in asks it. */
export type AskGit = (folder: string, args: string[], options?: RunGitOptions) => Promise<string>

/**
 * Makes the network setup of one host, for a command in a folder whose own config may name an ssh command. Where
 * the sign-in window is, is worked out once for the host, from its own git: one host's answer is no use to another's.
 */
export function networkAccessOf(git: AskGit, findAskpass: FindAskpass = askpassFinder((folder) => git(folder, ['--exec-path']))) {
  return async (folder: string, { quietly = false }: { quietly?: boolean } = {}): Promise<NetworkAccess> => {
    const [askpass, configured] = await Promise.all([
      quietly ? null : findAskpass(folder),
      // Exit code 1: not set.
      git(folder, ['config', '--get', 'core.sshCommand'], { okExitCodes: [1] }),
    ])
    const ownSshCommand = hasOwnSshCommand(process.env, configured)
    return quietly ? quietNetworkAccess(ownSshCommand) : networkAccess(askpass, ownSshCommand)
  }
}
