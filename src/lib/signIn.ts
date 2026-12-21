// What git says when a remote wants the user to sign in, and who it was. Everything here reads git's own words, so
// the command has to run in English (LC_ALL=C).
//
// What the rules are based on, with no prompt allowed (no terminal, no askpass, GCM_INTERACTIVE=never, BatchMode):
//   git 2.46 with Git Credential Manager 2.5, against a local HTTP server:
//     401, whatever it offers → "could not read Username for '<host>': terminal prompts disabled" ("Password" when the
//       URL names the user); credentials it didn't take → "Authentication failed for '<url>'"
//     403, 404, 407, 5xx, no such host, nothing listening → "unable to access …", "repository … not found"
//   OpenSSH 9.8, against a local SSH server:
//     a host never seen → "Host key verification failed." and nothing else
//     a host whose key has changed, or any unknown host with StrictHostKeyChecking=yes → the same, after a line ending
//       "you have requested strict checking." There ssh refuses without asking, so no window would help.
//     a key with a passphrase, a key the server doesn't know, a password wanted → "user@host: Permission denied (…).",
//       with the ways to sign in that the server offers
// Servers, and gateways in front of them, refuse in the same words for reasons no sign-in would change ("remote: Permission
// denied (repository is archived)."), and ssh prints what the other side says as it comes. So ssh's own line is taken
// whole: who, where, and nothing but ways to sign in that ssh knows.

/** Git found no credentials to send, or the server didn't take those it found. */
const HTTP_SIGN_IN = /^fatal: (?:could not read (?:Username|Password) for|Authentication failed for) /m

/** The ways to sign in that OpenSSH's client knows (`authmethods` in its sshconnect2.c). */
const SSH_METHODS = ['publickey', 'password', 'keyboard-interactive', 'hostbased', 'gssapi-with-mic', 'gssapi-keyex'].join('|')

/** The server took none of the keys ssh could use without asking. */
const SSH_SIGN_IN = new RegExp(String.raw`^\S+@\S+: Permission denied \((?:${SSH_METHODS})(?:,(?:${SSH_METHODS}))*\)\.\s*$`, 'm')

const SSH_UNKNOWN_HOST = /^Host key verification failed\.?\s*$/m
const SSH_REFUSES_HOST = /you have requested strict checking/

/**
 * Whether git failed only because nobody was there to answer: a password, a passphrase, or whether to trust a host not
 * seen before. Anything else is an ordinary failure, and so is whatever isn't recognised: asking wouldn't help it, and a
 * window nobody expected is worse than a failure that says why.
 */
export function needsSignIn(stderr: string): boolean {
  if (HTTP_SIGN_IN.test(stderr) || SSH_SIGN_IN.test(stderr)) return true
  return SSH_UNKNOWN_HOST.test(stderr) && !SSH_REFUSES_HOST.test(stderr)
}

/** `scheme://[user[:password]@]host[:port]/…` */
const URL_HOST = /^[a-z][a-z\d+.-]*:\/\/(?:[^/]*@)?([^/@]+)/i
/** `[user@]host:path`; a host of one letter would be a Windows drive. */
const SCP_LIKE_HOST = /^(?:[^@/\\]*@)?([^:/\\@]{2,}):(?!\/\/)/

/** Where a remote's user signs in: its host, as messages name it. A URL that names none (a folder) stands for itself. */
export function signInPlace(url: string): string {
  const host = (URL_HOST.exec(url) ?? SCP_LIKE_HOST.exec(url))?.[1]
  return host === undefined ? withoutCredentials(url) : host.toLowerCase()
}

/**
 * Text with the user's part taken out of every URL in it: it may be a password, or a token given as the user's name
 * (`https://<token>@github.com/…`). Git leaves the password out of what it prints, but not the user's name.
 */
export function withoutCredentials(text: string): string {
  return text.replace(/([a-z][a-z\d+.-]*:\/\/)[^\s/]*@/gi, '$1')
}

/** Lines that aren't why a fetch failed: advice, warnings, and the frame ssh draws round its loudest one. */
const NOT_THE_REASON = /^(?:hint:|warning:|\*\*|@)/i
/** Ssh says this last, under ten lines of warning. */
const CHANGED_HOST = /^Host key for \S+ has changed/m
/** Who is speaking: git, or the server through it. */
const SPEAKER = /^(?:fatal|error|remote):\s*/
/**
 * A line with words in it. Servers frame what they say with lines that have none: an empty `remote:` line, or a rule
 * of `=` (GitLab, for a project that isn't there).
 */
const HAS_WORDS = /[\p{L}\p{N}]/u

/** Why a fetch failed, as one line that follows "Couldn’t fetch tools: ", from all git wrote to stderr. */
export function fetchFailureReason(stderr: string): string {
  const changed = CHANGED_HOST.exec(stderr)
  if (changed) return `${lowerFirst(changed[0])}, so it may not be the same computer: check it in a terminal`
  const said = stderr.split(/\r?\n/).filter((line) => !NOT_THE_REASON.test(line))
  const reason = said.map((line) => line.replace(SPEAKER, '').trim()).find((line) => HAS_WORDS.test(line)) ?? ''
  return withoutCredentials(reason.replace(/\.$/, '')) || 'git gave no reason'
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
