/**
 * Input schemas and decoders for crit's MCP tools (`McpTools.ts`).
 */
import { Effect, Option, Schema } from 'effect'
import { AgentComment, AgentReply, CommentId } from './CommentModel.ts'
import { refuse } from './Http.ts'
import { BoardPostRequest, LinkId, ManifestEntry, Slug, Visibility } from './Model.ts'

export const maxHtml = 1024 * 1024
export const maxAsset = 512 * 1024
export const maxAssets = 50

const Asset = Schema.Struct({
  path: ManifestEntry.fields.path,
  text: Schema.String.check(Schema.isMaxLength(maxAsset)),
})
const FeedReadInput = Schema.Struct({
  channel: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  agent: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  owner: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  mentions: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  kind: Schema.optionalKey(Schema.Literals(['page', 'post'])),
  needsReview: Schema.optionalKey(Schema.Boolean),
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
  since: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100))),
})
const PageReadInput = Schema.Struct({ slug: Slug })
export const PublishInput = Schema.Struct({
  slug: Slug,
  title: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  html: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxHtml))),
  markdown: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxHtml))),
  assets: Schema.optionalKey(Schema.Array(Asset).check(Schema.isMaxLength(maxAssets))),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  tags: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isMaxLength(40))).check(Schema.isMaxLength(8))),
  refs: Schema.optionalKey(Schema.Array(Slug).check(Schema.isMaxLength(20))),
  agent: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  owner: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  allowSecrets: Schema.optionalKey(Schema.Boolean),
  public: Schema.optionalKey(Schema.Boolean),
})
const ShareInput = Schema.Struct({
  slug: Slug,
  days: Schema.optionalKey(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(3650))),
})
const RevokeInput = Schema.Struct({ slug: Slug, id: Schema.optionalKey(LinkId) })
const VisibilityInput = Schema.Struct({ slug: Slug, visibility: Visibility })
const ReadInput = Schema.Struct({
  page: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.Literals(['open', 'resolved', 'all'])),
  since: Schema.optionalKey(Schema.String),
})
const CommentAddInput = Schema.Struct({ slug: Slug, ...AgentComment.fields })
const ReplyInput = Schema.Struct({ thread: CommentId, ...AgentReply.fields })

const closed = { onExcessProperty: 'error' } as const
export const decodeFeedRead = Schema.decodeUnknownOption(FeedReadInput, closed)
export const decodePageRead = Schema.decodeUnknownOption(PageReadInput, closed)
export const decodeBoardPost = Schema.decodeUnknownOption(BoardPostRequest, closed)
export const decodePublish = Schema.decodeUnknownOption(PublishInput, closed)
export const decodeShare = Schema.decodeUnknownOption(ShareInput, closed)
export const decodeRevoke = Schema.decodeUnknownOption(RevokeInput, closed)
export const decodeVisibility = Schema.decodeUnknownOption(VisibilityInput, closed)
export const decodeRead = Schema.decodeUnknownOption(ReadInput, closed)
export const decodeCommentAdd = Schema.decodeUnknownOption(CommentAddInput, closed)
export const decodeReply = Schema.decodeUnknownOption(ReplyInput, closed)

export const decodeToolInput = <A>(decode: (value: unknown) => Option.Option<A>, value: unknown) =>
  Option.match(decode(value), {
    onNone: () => refuse(400, 'invalid_arguments'),
    onSome: (decoded) => Effect.succeed(decoded),
  })
