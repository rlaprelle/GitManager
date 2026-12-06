import type { CommitDetails } from '@/types/git'

/** How many lines of a message's body the details show before "Show the whole message". */
export const PREVIEW_LINES = 3

/**
 * How much of a body the details show at most before "Show the whole message", however few lines it is
 * on: a paragraph with no line breaks of its own wraps onto as many lines as it is long.
 */
export const PREVIEW_CHARACTERS = 280

/** The start of a message's body to show, and whether there is more of it than that. */
export interface MessagePreview {
  text: string
  more: boolean
}

export function messagePreview(body: string): MessagePreview {
  const lines = body.split('\n').slice(0, PREVIEW_LINES).join('\n').trimEnd()
  const text = lines.length > PREVIEW_CHARACTERS ? `${lines.slice(0, PREVIEW_CHARACTERS).trimEnd()}…` : lines
  return { text, more: text !== body }
}

/**
 * The commit was made by someone other than its author, or later than it was written (a rebase, a
 * cherry-pick, an amend). Otherwise the committer says nothing the author doesn't.
 */
export function committedApart({ author, committer }: CommitDetails): boolean {
  return committedBySomeoneElse({ author, committer }) || Date.parse(author.date) !== Date.parse(committer.date)
}

export function committedBySomeoneElse({ author, committer }: Pick<CommitDetails, 'author' | 'committer'>): boolean {
  return author.name !== committer.name || author.email !== committer.email
}
