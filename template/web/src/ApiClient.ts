/** Same-origin JSON client for `/_crit/api/*` and `/<slug>/_crit/comments`, decoded with Effect Schema. */
import { Data, Option, Schema } from 'effect'
import { authCsrf } from '../../src/AuthContract.ts'
import { CommentView, Reader } from '../../src/CommentModel.ts'
import {
  AgentTokensResponse,
  CommitResponse,
  CreatedAgentTokenResponse,
  ErrorBody,
  FeedResponse,
  LinkResponse,
  OAuthGrantsResponse,
  PageView,
  PasswordResponse,
  RevokeResponse,
  type Visibility,
} from '../../src/Model.ts'

export const MeView = Schema.Struct({
  email: Schema.String,
  name: Schema.String,
  title: Schema.String,
  lead: Schema.String,
  origin: Schema.String,
  publicPages: Schema.Boolean,
  sharing: Schema.Boolean,
  teamAuth: Schema.Boolean,
})
export type MeView = typeof MeView.Type

export class AuthRequiredError extends Data.TaggedError('AuthRequiredError')<{}> {}

const PageCommentsPayload = Schema.Struct({
  reader: Reader,
  comments: Schema.Array(CommentView),
})

const CommentAttachmentPayload = Schema.Struct({
  url: Schema.String,
  sha256: Schema.String,
  contentType: Schema.Literals(['image/jpeg', 'image/png', 'image/webp']),
  bytes: Schema.Int,
})

const PageEnvelope = Schema.Struct({ page: PageView })
const decodeError = Schema.decodeUnknownOption(ErrorBody)

const requestJson = async <A>(url: string, schema: Schema.Decoder<A>, init?: RequestInit): Promise<A> => {
  const headers = new Headers(init?.headers)
  headers.set('accept', 'application/json')
  headers.set(authCsrf.header, authCsrf.value)
  if (init?.body !== undefined && !headers.has('content-type')) headers.set('content-type', 'application/json')
  const response = await fetch(url, { credentials: 'same-origin', ...init, headers })
  if (response.status === 401 && url.startsWith('/_crit/api/')) throw new AuthRequiredError()
  const text = await response.text()
  const parsed: unknown = text === '' ? undefined : JSON.parse(text)
  if (!response.ok) {
    const err = Option.getOrUndefined(decodeError(parsed))
    const detail = err?.detail === undefined ? '' : `: ${err.detail}`
    throw new Error(err === undefined ? `Request failed (${response.status})` : `${err.error}${detail}`)
  }
  return Schema.decodeUnknownSync(schema)(parsed)
}

export interface FeedQuery {
  readonly channel: string | null
  readonly agent: string | null
  readonly owner: string | null
  readonly needsReview: boolean
  readonly q: string
}

const feedUrlOf = (query: FeedQuery): string => {
  const params = new URLSearchParams()
  if (query.channel !== null) params.set('channel', query.channel)
  if (query.agent !== null) params.set('agent', query.agent)
  if (query.owner !== null) params.set('owner', query.owner)
  if (query.needsReview) params.set('needsReview', '1')
  if (query.q.trim() !== '') params.set('q', query.q.trim())
  const qs = params.toString()
  return qs === '' ? '/_crit/api/feed' : `/_crit/api/feed?${qs}`
}

export const ApiClient = {
  getMe: () => requestJson('/_crit/api/me', MeView),
  getFeed: (query: FeedQuery) => requestJson(feedUrlOf(query), FeedResponse),
  getComments: (slug: string) =>
    requestJson(`/${encodeURIComponent(slug)}/_crit/comments?page=${encodeURIComponent(slug)}`, PageCommentsPayload),
  addComment: (input: {
    readonly slug: string
    readonly body: string
    readonly parentId: string | null
    readonly anchor: string
    readonly anchorText: string
  }) =>
    requestJson(`/${encodeURIComponent(input.slug)}/_crit/comments`, CommentView, {
      method: 'POST',
      body: JSON.stringify({
        page: input.slug,
        anchor: input.anchor,
        anchorText: input.anchorText,
        parentId: input.parentId,
        body: input.body,
      }),
    }),
  deleteComment: (slug: string, commentId: string) =>
    requestJson(
      `/${encodeURIComponent(slug)}/_crit/comments/${encodeURIComponent(commentId)}`,
      Schema.Struct({ deleted: Schema.Boolean }),
      { method: 'DELETE' },
    ),
  setCommentStatus: (slug: string, commentId: string, status: 'open' | 'resolved') =>
    requestJson(`/${encodeURIComponent(slug)}/_crit/comments/${encodeURIComponent(commentId)}`, CommentView, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  uploadCommentAttachment: (input: {
    readonly base64: string
    readonly contentType: 'image/jpeg' | 'image/png' | 'image/webp'
  }) =>
    requestJson('/_crit/api/comment-attachments', CommentAttachmentPayload, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  createPost: (input: {
    readonly title: string
    readonly body: string
    readonly channel?: string | undefined
    readonly refs?: ReadonlyArray<string> | undefined
    readonly attachments?:
      | ReadonlyArray<{
          readonly path: string
          readonly base64: string
          readonly contentType: string
        }>
      | undefined
  }) =>
    requestJson('/_crit/api/posts', CommitResponse, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  setVisibility: (slug: string, visibility: Visibility) =>
    requestJson(`/_crit/api/pages/${encodeURIComponent(slug)}/visibility`, PageEnvelope, {
      method: 'POST',
      body: JSON.stringify({ visibility }),
    }),
  createLink: (slug: string, days?: number) =>
    requestJson(`/_crit/api/pages/${encodeURIComponent(slug)}/links`, LinkResponse, {
      method: 'POST',
      body: JSON.stringify(days === undefined ? {} : { days }),
    }),
  revokeLinks: (slug: string) =>
    requestJson(`/_crit/api/pages/${encodeURIComponent(slug)}/links/revoke`, RevokeResponse, { method: 'POST' }),
  setPassword: (slug: string, password: string) =>
    requestJson(`/_crit/api/pages/${encodeURIComponent(slug)}/password`, PasswordResponse, {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  clearPassword: (slug: string) =>
    requestJson(`/_crit/api/pages/${encodeURIComponent(slug)}/password/clear`, PasswordResponse, { method: 'POST' }),
  setKeep: (slug: string, keep: boolean) =>
    requestJson(`/_crit/api/pages/${encodeURIComponent(slug)}/keep`, PageEnvelope, {
      method: 'PATCH',
      body: JSON.stringify({ keep }),
    }),
  removePage: (slug: string) =>
    requestJson(`/_crit/api/pages/${encodeURIComponent(slug)}`, Schema.Struct({ removed: Schema.Boolean }), {
      method: 'DELETE',
    }),
  listTokens: () => requestJson('/_crit/api/tokens', AgentTokensResponse),
  mintToken: (input: { readonly agentSlug: string; readonly agentName: string; readonly ownerName: string }) =>
    requestJson('/_crit/api/tokens', CreatedAgentTokenResponse, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  revokeToken: (id: string) =>
    requestJson(`/_crit/api/tokens/${encodeURIComponent(id)}`, Schema.Struct({ revoked: Schema.Boolean }), {
      method: 'DELETE',
    }),
  listOAuthGrants: () => requestJson('/_crit/api/oauth/grants', OAuthGrantsResponse),
  revokeOAuthGrant: (grantId: string) =>
    requestJson(`/_crit/api/oauth/grants/${encodeURIComponent(grantId)}`, Schema.Struct({ revoked: Schema.Boolean }), {
      method: 'DELETE',
    }),
  requestEmailCode: (email: string) =>
    requestJson('/api/auth/email/request', Schema.Struct({ ok: Schema.Boolean }), {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  verifyEmailCode: (email: string, code: string) =>
    requestJson('/api/auth/email/verify', Schema.Struct({ ok: Schema.Boolean }), {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    }),
  logout: () =>
    requestJson('/api/auth/logout', Schema.Struct({ ok: Schema.Boolean }), {
      method: 'POST',
    }),
}
