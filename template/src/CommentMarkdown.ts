/** The comments as Markdown, which is how agents read them: grouped by page, then thread, open threads first. */
import type { AgentThread, CommentView } from './CommentModel.ts'

const oneLine = (text: string): string => text.replaceAll(/\s+/gu, ' ').trim()

const when = (iso: string): string => iso.slice(0, 16).replace('T', ' ')

const who = (comment: CommentView): string =>
  comment.authorKind === 'member' ? comment.author : `${comment.author} (${comment.authorKind})`

/** A body keeps its lines, indented under its bullet; relative crit attachment URLs expand to absolute links for agents. */
const bodyOf = (comment: CommentView, indent: string, linkBase: string | undefined): string =>
  comment.body
    .trim()
    .replaceAll(
      /(\]\()(\/_crit\/attachments\/[0-9a-f]{64}\.[a-z]+)(\))/gu,
      (_, open: string, path: string, close: string) =>
        `${open}${linkBase === undefined ? path : `${linkBase}${path}`}${close}`,
    )
    .split('\n')
    .map((line) => `${indent}  ${line}`)
    .join('\n')

const comment = (item: CommentView, indent: string, linkBase: string | undefined): string =>
  `${indent}- **${who(item)}**, ${when(item.createdAt)}:\n${bodyOf(item, indent, linkBase)}`

const thread = (item: AgentThread, linkBase: string | undefined): string => {
  const state = item.root.status === 'open' ? 'open' : `resolved by ${item.root.statusBy ?? 'someone'}`
  const anchor = oneLine(item.root.anchorText) === '' ? item.root.anchor : oneLine(item.root.anchorText)
  return [
    `### "${anchor.slice(0, 160)}" [${state}]`,
    `thread \`${item.root.id}\``,
    '',
    comment(item.root, '', linkBase),
    ...item.replies.map((reply) => comment(reply, '  ', linkBase)),
  ].join('\n')
}

/** `linkBase` is where a person opens pages signed in (the team's address), when the site has a team side. */
export const threadsMarkdown = (threads: ReadonlyArray<AgentThread>, linkBase: string | undefined): string => {
  if (threads.length === 0) return 'No comments.\n'
  const open = threads.filter((item) => item.root.status === 'open').length
  const pages = [...new Set(threads.map((item) => item.page))]
  const sections = pages.map((page) => {
    const own = threads.filter((item) => item.page === page)
    const first = own[0]
    const title = first === undefined || first.pageTitle === '' ? page : `${first.pageTitle} (${page})`
    const removed = first?.removed === true ? ' — this page was taken down' : ''
    const link = linkBase === undefined || first?.removed === true ? '' : `\n${linkBase}/${page}`
    const ordered = [
      ...own.filter((item) => item.root.status === 'open'),
      ...own.filter((item) => item.root.status !== 'open'),
    ]
    return `## ${title}${removed}${link}\n\n${ordered.map((t) => thread(t, linkBase)).join('\n\n')}`
  })
  const reply =
    'Reply with the `comment_reply` tool, or with `bun run comments reply <thread> "…"` in the repository. People resolve threads; agents do not.'
  return `# Comments: ${open} open of ${threads.length} threads\n\n${reply}\n\n${sections.join('\n\n')}\n`
}
