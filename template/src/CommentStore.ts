/** Every D1 statement for comments (migrations/0002_comments.sql), compiled and checked by Reylo. */
import { Effect, Option } from 'effect'
import countGuestPosts from '../sql/comments/count_guest_posts.sql'
import deleteComment from '../sql/comments/delete_comment.sql'
import insertComment from '../sql/comments/insert_comment.sql'
import listAllComments from '../sql/comments/list_all_comments.sql'
import listCommentsBySlug from '../sql/comments/list_comments_by_slug.sql'
import listPageComments from '../sql/comments/list_page_comments.sql'
import markStatusSql from '../sql/comments/mark_status.sql'
import readComment from '../sql/comments/read_comment.sql'
import { AuthorKind, type CommentStatus, type CommentView } from './CommentModel.ts'
import { attempt } from './Http.ts'

type AuthorKindValue = typeof AuthorKind.Type

export interface CommentRow {
  readonly id: string
  readonly page: string
  readonly slug: string
  readonly anchor: string
  readonly anchor_text: string
  readonly author: string
  readonly author_kind: AuthorKindValue
  readonly author_key_hash: string | null
  readonly body: string
  readonly created_at: string
  readonly parent_id: string | null
  readonly status: CommentStatus
  readonly status_by: string | null
  readonly status_at: string | null
  readonly link_hash: string | null
}

export interface AgentRow extends CommentRow {
  readonly page_title: string | null
  readonly page_removed: number
}

type RawCommentRow = NonNullable<Awaited<ReturnType<typeof readComment.run>>>
type RawAgentRow = Awaited<ReturnType<typeof listAllComments.run>>[number]

const authorKindOf = (raw: string): AuthorKindValue =>
  raw === 'member' ? 'member' : raw === 'agent' ? 'agent' : 'guest'

const statusOf = (raw: string): CommentStatus => (raw === 'resolved' ? 'resolved' : 'open')

const toCommentRow = (row: RawCommentRow): CommentRow => ({
  ...row,
  author_kind: authorKindOf(row.author_kind),
  status: statusOf(row.status),
})

const toAgentRow = (row: RawAgentRow): AgentRow => ({
  ...row,
  author_kind: authorKindOf(row.author_kind),
  status: statusOf(row.status),
})

/** A comment as readers get it. `keyHash` is the reader's own: a comment written under it is theirs to delete. */
export const commentView = (row: CommentRow, keyHash: string | undefined): CommentView => ({
  id: row.id,
  page: row.page,
  anchor: row.anchor,
  anchorText: row.anchor_text,
  author: row.author,
  authorKind: row.author_kind,
  body: row.body,
  createdAt: row.created_at,
  parentId: row.parent_id,
  status: row.status,
  statusBy: row.status_by,
  statusAt: row.status_at,
  mine: keyHash !== undefined && row.author_key_hash === keyHash,
})

/** One page's comments, oldest first. */
export const commentsOn = (db: D1Database, page: string) =>
  attempt(() => listPageComments.run(db, { page })).pipe(Effect.map((rows) => rows.map(toCommentRow)))

export const commentOf = (db: D1Database, id: string) =>
  attempt(() => readComment.run(db, { id })).pipe(
    Effect.map((row) => (row === null ? Option.none<CommentRow>() : Option.some(toCommentRow(row)))),
  )

export const addComment = (db: D1Database, row: CommentRow) =>
  attempt(() =>
    insertComment.run(db, {
      id: row.id,
      page: row.page,
      slug: row.slug,
      anchor: row.anchor,
      anchor_text: row.anchor_text,
      author: row.author,
      author_kind: row.author_kind,
      author_key_hash: row.author_key_hash,
      body: row.body,
      created_at: row.created_at,
      parent_id: row.parent_id,
      status: row.status,
      status_by: row.status_by,
      status_at: row.status_at,
      link_hash: row.link_hash,
    }),
  )

export const markStatus = (db: D1Database, id: string, status: CommentStatus, by: string | null, at: string | null) =>
  attempt(() => markStatusSql.run(db, { id, status, status_by: by, status_at: at }))

/**
 * Deletes one comment its author wrote, unless someone answered it: other people's words are never deleted with it.
 * Answers whether a row went.
 */
export const dropComment = (db: D1Database, id: string, keyHash: string) =>
  attempt(() => deleteComment.run(db, { id, key_hash: keyHash })).pipe(Effect.map((row) => row !== null))

/** How many comments guests posted through one share link since `since`. */
export const guestPostsSince = (db: D1Database, linkHash: string, since: string) =>
  attempt(() => countGuestPosts.run(db, { link_hash: linkHash, since })).pipe(Effect.map((row) => row?.posts ?? 0))

/**
 * Comments for the agents' API: every page's, or one name's, with the page's title and whether it was taken down
 * (a removed page keeps its comments).
 */
export const commentsFor = (db: D1Database, slug: string | undefined) =>
  attempt(() => (slug === undefined ? listAllComments.run(db) : listCommentsBySlug.run(db, { slug }))).pipe(
    Effect.map((rows) => rows.map(toAgentRow)),
  )
