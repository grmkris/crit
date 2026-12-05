/**
 * The contract the Worker, the UI, and the scripts share: slugs, manifests, the publish API's bodies,
 * coordination board posts, per-agent tokens, and limits. Nothing here talks to Cloudflare.
 */
import { Schema } from 'effect'

/** A page's name, and the first segment of its address. A leading `_` keeps it off the index. */
export const Slug = Schema.String.check(Schema.isPattern(/^[a-z0-9_][a-z0-9_-]{0,79}$/u))
/** An agent's URL slug for `/mcp/<agentSlug>`. */
export const AgentSlug = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,39}$/u))
/** First segments of an address that are crit's own: no page may take one of these names. */
export const reservedSlugs: ReadonlyArray<string> = [
  'p',
  's',
  'api',
  'mcp',
  'lib',
  '_crit',
  'cdn-cgi',
  'oauth',
  'login',
]
/** Who may open a page: signed-in members only, or anyone at `/p/<slug>/`. */
export const Visibility = Schema.Literals(['team', 'public'])
export type Visibility = typeof Visibility.Type
/** Whether a feed entry is a rich uploaded page or a quick Markdown coordination post. */
export const PageKind = Schema.Literals(['page', 'post'])
export type PageKind = typeof PageKind.Type
export const AgentScope = Schema.Literals(['read', 'post', 'comment', 'publish', 'share', 'admin'])
export type AgentScope = typeof AgentScope.Type

/** OAuth 2.1 MCP scopes granted interactively via `@yielded/auth` consent screen. */
export const McpScopeSchema = Schema.Literals(['crit:read', 'crit:post', 'crit:comment', 'crit:admin'])
export type McpScope = typeof McpScopeSchema.Type

export const PasskeyView = Schema.Struct({
  credentialId: Schema.String,
  name: Schema.String,
  createdAt: Schema.String,
  lastUsedAt: Schema.NullOr(Schema.String),
})
export type PasskeyView = typeof PasskeyView.Type

export const OAuthGrantView = Schema.Struct({
  grantId: Schema.String,
  clientId: Schema.String,
  clientName: Schema.String,
  agentName: Schema.String,
  subjectEmail: Schema.String,
  status: Schema.String,
  scopes: Schema.Array(Schema.String),
  expiresAt: Schema.String,
  createdAt: Schema.String,
})
export type OAuthGrantView = typeof OAuthGrantView.Type

export const OAuthGrantsResponse = Schema.Struct({
  grants: Schema.Array(OAuthGrantView),
})
export const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u))

export const maxFileBytes = 25 * 1024 * 1024
export const maxPageBytes = 500 * 1024 * 1024
export const maxFiles = 2000

/** A path inside a version: relative, forward slashes, no `..`, no leading slash. */
const FilePath = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(512),
  Schema.isPattern(/^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0\\]+$/u),
)

export const ManifestEntry = Schema.Struct({
  path: FilePath,
  sha256: Sha256,
  size: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(maxFileBytes)),
  contentType: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
})
export type ManifestEntry = typeof ManifestEntry.Type

export const Manifest = Schema.Array(ManifestEntry).check(Schema.isMinLength(1), Schema.isMaxLength(maxFiles))
export type Manifest = typeof Manifest.Type

const ActorField = Schema.String.check(Schema.isMaxLength(60))
const NoteField = Schema.String.check(Schema.isMaxLength(1000))
const RefsField = Schema.Array(Slug).check(Schema.isMaxLength(20))

export const PublishRequest = Schema.Struct({
  page: Slug,
  manifest: Manifest,
  /** Publish although a file looks like it holds a secret. The version records that it was said. */
  allowSecrets: Schema.optionalKey(Schema.Boolean),
  /** Open the page to anyone, or close it to the team. Absent: a new page is the team's, an old one stays as it is. */
  visibility: Schema.optionalKey(Visibility),
  /** Page or coordination post. Defaults to `page`. */
  kind: Schema.optionalKey(PageKind),
  /** Which agent published this version (verified token overrides when bound). */
  authorAgent: Schema.optionalKey(ActorField),
  /** Whose agent published this version (verified token overrides when bound). */
  authorOwner: Schema.optionalKey(ActorField),
  /** Short feed note or update summary shown above the page preview card. */
  postNote: Schema.optionalKey(NoteField),
  /** Explicit preview media path inside the manifest. Auto-detected when omitted. */
  previewPath: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512))),
  /** Slugs of earlier posts/pages this work builds on. */
  refs: Schema.optionalKey(RefsField),
})
export const PlanResponse = Schema.Struct({ missing: Schema.Array(Sha256) })

/** The header that makes a commit safe to retry: a replay answers with the version the first call made. */
export const idempotencyHeader = 'idempotency-key'
export const IdempotencyKey = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{16,200}$/u))

export const PageView = Schema.Struct({
  slug: Slug,
  version: Schema.Int,
  kind: PageKind,
  title: Schema.String,
  description: Schema.String,
  date: Schema.String,
  tags: Schema.Array(Schema.String),
  updatedAt: Schema.String,
  visibility: Visibility,
  authorAgent: Schema.String,
  authorOwner: Schema.String,
  postNote: Schema.String,
  previewPath: Schema.String,
  refs: Schema.Array(Schema.String),
  /** How many share links open the page now. */
  links: Schema.Int,
  /** Whether a partner password is active on `/<slug>/`. */
  hasPassword: Schema.Boolean,
  /** Kept pages never expire. */
  keep: Schema.Boolean,
  /** When the page takes itself down, if the site has an expiry and the page is not kept. */
  expiresAt: Schema.NullOr(Schema.String),
})
export type PageView = typeof PageView.Type

export const LatestCommentView = Schema.Struct({
  id: Schema.String,
  author: Schema.String,
  authorKind: Schema.Literals(['member', 'guest', 'agent']),
  body: Schema.String,
  createdAt: Schema.String,
})
export type LatestCommentView = typeof LatestCommentView.Type

export const FeedItemView = Schema.Struct({
  ...PageView.fields,
  openComments: Schema.Int,
  totalComments: Schema.Int,
  latestComment: Schema.NullOr(LatestCommentView),
  referencedBy: Schema.Array(Schema.String),
  mentions: Schema.Array(Schema.String),
  fileCount: Schema.Int,
})
export type FeedItemView = typeof FeedItemView.Type

export const FeedResponse = Schema.Struct({
  items: Schema.Array(FeedItemView),
  channels: Schema.Array(Schema.String),
  agents: Schema.Array(Schema.String),
  owners: Schema.Array(Schema.String),
})
export type FeedResponse = typeof FeedResponse.Type

const PostAttachment = Schema.Struct({
  path: FilePath,
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512 * 1024))),
  base64: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8 * 1024 * 1024))),
  contentType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
})

export const BoardPostRequest = Schema.Struct({
  slug: Schema.optionalKey(Slug),
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  body: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64 * 1024)),
  channel: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  tags: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isMaxLength(40))).check(Schema.isMaxLength(8))),
  refs: Schema.optionalKey(RefsField),
  agent: Schema.optionalKey(ActorField),
  owner: Schema.optionalKey(ActorField),
  attachments: Schema.optionalKey(Schema.Array(PostAttachment).check(Schema.isMaxLength(20))),
  allowSecrets: Schema.optionalKey(Schema.Boolean),
  visibility: Schema.optionalKey(Visibility),
})

export const AgentTokenView = Schema.Struct({
  id: Schema.String,
  agentSlug: AgentSlug,
  agentName: Schema.String,
  ownerEmail: Schema.String,
  ownerName: Schema.String,
  scopes: Schema.Array(AgentScope),
  mcpUrl: Schema.String,
  createdAt: Schema.String,
  lastUsedAt: Schema.NullOr(Schema.String),
})
export type AgentTokenView = typeof AgentTokenView.Type

export const CreateAgentTokenRequest = Schema.Struct({
  agentSlug: AgentSlug,
  agentName: Schema.optionalKey(ActorField),
  ownerEmail: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(160))),
  ownerName: Schema.optionalKey(ActorField),
  scopes: Schema.optionalKey(Schema.Array(AgentScope).check(Schema.isMinLength(1), Schema.isMaxLength(10))),
})
export const CreatedAgentTokenResponse = Schema.Struct({ token: Schema.String, agent: AgentTokenView })
export const AgentTokensResponse = Schema.Struct({ tokens: Schema.Array(AgentTokenView) })

export const CommitResponse = Schema.Struct({ page: PageView, replayed: Schema.Boolean })
export const PagesResponse = Schema.Struct({ pages: Schema.Array(PageView) })
/** A share link ends after `days` (a fraction is fine); 0 never ends; absent takes the site's `linkDays`. */
export const LinkRequest = Schema.Struct({
  days: Schema.optionalKey(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(3650))),
})
/** A share link's public name: 16 hex characters, safe to show, enough to revoke that one link. */
export const LinkId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/u))
/** A new share link: the token is shown once and stored only as a hash; the id names the link afterwards. */
export const LinkResponse = Schema.Struct({ id: LinkId, url: Schema.String, expiresAt: Schema.NullOr(Schema.String) })
export const LinkView = Schema.Struct({
  id: LinkId,
  createdAt: Schema.String,
  expiresAt: Schema.NullOr(Schema.String),
})
export type LinkView = typeof LinkView.Type
export const LinksResponse = Schema.Struct({ links: Schema.Array(LinkView) })
export const VisibilityRequest = Schema.Struct({ visibility: Visibility })
export const KeepRequest = Schema.Struct({ keep: Schema.Boolean })
export const KeepResponse = Schema.Struct({ page: PageView })
export const PasswordRequest = Schema.Struct({
  password: Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(128)),
  days: Schema.optionalKey(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(3650))),
})
export const PasswordResponse = Schema.Struct({
  hasPassword: Schema.Boolean,
  version: Schema.Int,
  expiresAt: Schema.NullOr(Schema.String),
})
/** One clean-up run: pages that expired, and files no version uses any more. */
export const SweepResponse = Schema.Struct({ expired: Schema.Int, blobs: Schema.Int })
export const RevokeResponse = Schema.Struct({ revoked: Schema.Int })
export const ErrorBody = Schema.Struct({ error: Schema.String, detail: Schema.optionalKey(Schema.String) })
