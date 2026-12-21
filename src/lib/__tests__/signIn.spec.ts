import { describe, expect, it } from 'vitest'
import { fetchFailureReason, needsSignIn, signInPlace, withoutCredentials } from '../signIn'

/** What git adds after ssh has failed, whatever the reason. */
const AFTER_SSH = `fatal: Could not read from remote repository.

Please make sure you have the correct access rights
and the repository exists.
`

const CHANGED_HOST = `@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
IT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!
Offending ED25519 key in known_hosts:1
Host key for [127.0.0.1]:58480 has changed and you have requested strict checking.
Host key verification failed.
${AFTER_SSH}`

/** GitLab's answer over ssh for a project that isn't there, or that the user can't see: a frame of lines round it. */
const GITLAB_NOT_FOUND = `remote:
remote: ========================================================================
remote:
remote: The project you were looking for could not be found or you don't have permission to view it.
remote:
remote: ========================================================================
remote:
${AFTER_SSH}`

// What git 2.46, Git Credential Manager 2.5 and OpenSSH 9.8 really wrote, when they might not ask.
describe('needsSignIn', () => {
  it.each([
    ['no credentials', "fatal: could not read Username for 'https://example.com': terminal prompts disabled\n"],
    [
      'no credentials, with Git Credential Manager',
      "fatal: Cannot prompt because user interactivity has been disabled.\nfatal: could not read Username for 'https://example.com': terminal prompts disabled\n",
    ],
    ['a URL that names the user', "fatal: could not read Password for 'https://ana@example.com': terminal prompts disabled\n"],
    ['credentials the server refused', "fatal: Authentication failed for 'https://example.com/tools.git/'\n"],
    ['a locked ssh key', `git@example.com: Permission denied (publickey).\n${AFTER_SSH}`],
    ['every way ssh knows', `corp\\ana@10.0.0.1: Permission denied (publickey,gssapi-keyex,gssapi-with-mic,password,keyboard-interactive,hostbased).\r\n${AFTER_SSH}`],
    ['a password for ssh', `git@example.com: Permission denied (publickey,password).\n${AFTER_SSH}`],
    ['a host not seen before', `Host key verification failed.\n${AFTER_SSH}`],
    ['ssh’s Windows line ends', `Host key verification failed.\r\n${AFTER_SSH}`],
  ])('is so for %s', (_what, stderr) => {
    expect(needsSignIn(stderr)).toBe(true)
  })

  it.each([
    ['no connection', "fatal: unable to access 'https://example.com/x/': Could not resolve host: example.com\n"],
    ['a refusal', "fatal: unable to access 'https://example.com/x/': The requested URL returned error: 403\n"],
    ['a proxy that wants a password', "fatal: unable to access 'https://example.com/x/': The requested URL returned error: 407\n"],
    ['no such repository', "fatal: repository 'https://example.com/x/' not found\n"],
    ['no such folder', "fatal: 'C:/gone' does not appear to be a git repository\n"],
    ['ssh that can’t connect', `ssh: connect to host example.com port 22: Connection refused\n${AFTER_SSH}`],
    ['a host whose key has changed', CHANGED_HOST],
    [
      'a host ssh is told not to ask about',
      `No ED25519 host key is known for example.com and you have requested strict checking.\nHost key verification failed.\n${AFTER_SSH}`,
    ],
    ['a server that refuses in ssh’s words, with a reason of its own', 'remote: Permission denied (repository is archived).\nfatal: unable to access\n'],
    ['a server that passes on another’s refusal', `remote: git@example.com: Permission denied (publickey).\n${AFTER_SSH}`],
    ['a gateway’s refusal, which ssh prints as it comes', `ana@tools: Permission denied (read-only).\n${AFTER_SSH}`],
    ['git’s own refusal', 'error: Permission denied (publickey).\n'],
    ['a file that can’t be written', "error: cannot open '.git/FETCH_HEAD': Permission denied\n"],
    ['nothing at all', ''],
  ])('isn’t so for %s', (_what, stderr) => {
    expect(needsSignIn(stderr)).toBe(false)
  })
})

describe('signInPlace', () => {
  it.each([
    ['https://github.com/ana/tools.git', 'github.com'],
    ['https://ana:secret@GitHub.com/ana/tools.git', 'github.com'],
    ['https://an@a:sec@github.com/ana/tools.git', 'github.com'],
    ['http://127.0.0.1:8080/tools', '127.0.0.1:8080'],
    ['ssh://git@example.com:2222/tools.git', 'example.com:2222'],
    ['git@github.com:ana/tools.git', 'github.com'],
    ['work:ana/tools.git', 'work'],
    ['C:\\repos\\tools', 'C:\\repos\\tools'],
    ['/srv/git/tools.git', '/srv/git/tools.git'],
    ['file:///srv/git/tools.git', 'file:///srv/git/tools.git'],
  ])('of %s is %s', (url, place) => {
    expect(signInPlace(url)).toBe(place)
  })
})

describe('withoutCredentials', () => {
  it('takes a password, and a token given as the user’s name, out of every URL', () => {
    expect(withoutCredentials("read 'https://token@example.com/x' and ssh://ana:pa@ss@example.org")).toBe(
      "read 'https://example.com/x' and ssh://example.org",
    )
  })

  it('leaves everything else alone', () => {
    const text = 'git@example.com: see https://example.com/@ana/x'
    expect(withoutCredentials(text)).toBe(text)
  })
})

describe('fetchFailureReason', () => {
  it.each([
    ["fatal: unable to access 'https://token@example.com/x/': Could not resolve host: example.com\n", "unable to access 'https://example.com/x/': Could not resolve host: example.com"],
    ["remote: Repository not found.\nfatal: repository 'https://example.com/x/' not found\n", 'Repository not found'],
    [`** WARNING: connection is not using a post-quantum key exchange algorithm.\nwarning: no\nhint: try\n\nssh: connect to host example.com port 22: Connection refused\r\n${AFTER_SSH}`, 'ssh: connect to host example.com port 22: Connection refused'],
    [CHANGED_HOST, 'host key for [127.0.0.1]:58480 has changed, so it may not be the same computer: check it in a terminal'],
    ['', 'git gave no reason'],
    // Servers frame what they say with lines of their own: GitLab, for a project that isn't there or can't be seen.
    [GITLAB_NOT_FOUND, "The project you were looking for could not be found or you don't have permission to view it"],
    ['remote:\nfatal: Could not read from remote repository.\n', 'Could not read from remote repository'],
    ['remote: \nremote: ----\nfatal: Could not read from remote repository.\n', 'Could not read from remote repository'],
  ])('finds it in %j', (stderr, reason) => {
    expect(fetchFailureReason(stderr)).toBe(reason)
  })
})
