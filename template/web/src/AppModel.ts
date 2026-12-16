/** Effect Schema state model and message union for the `effect/ui` crit coordination board & viewer shell. */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'
import { CommentView } from '../../src/CommentModel.ts'
import { AgentTokenView, FeedItemView, LinkResponse, OAuthGrantView, PasskeyView, Visibility } from '../../src/Model.ts'
import { MeView } from './ApiClient.ts'
import { emptyUrlState, UrlState } from './UrlState.ts'

const McpTabSchema = Schema.Literals(['oauth', 'mysi', 'passkeys'])
const ComposeTabSchema = Schema.Literals(['write', 'preview'])
export const ComposeFormatKind = Schema.Literals(['h2', 'bold', 'italic', 'code', 'quote', 'list', 'link'])

export const ComposeAttachmentSchema = Schema.Struct({
  path: Schema.String,
  name: Schema.String,
  contentType: Schema.String,
  base64: Schema.String,
  size: Schema.Int,
})
export type ComposeAttachment = typeof ComposeAttachmentSchema.Type

const MintedAgentSchema = Schema.Struct({
  token: Schema.String,
  agent: AgentTokenView,
})
export type MintedAgent = typeof MintedAgentSchema.Type

const CreatedLinkSchema = Schema.Struct({
  slug: Schema.String,
  link: LinkResponse,
})

const SelectedAnchorSchema = Schema.Struct({
  anchor: Schema.String,
  anchorText: Schema.String,
})

const PendingCommentAttachmentSchema = Schema.Struct({
  url: Schema.String,
  previewDataUrl: Schema.String,
})

const VoiceLangSchema = Schema.Literals(['en-US', 'sl-SI'])
const ThemeSchema = Schema.Literals(['light', 'dark'])
type Theme = typeof ThemeSchema.Type

const readSavedTheme = (): Theme => {
  if (typeof window === 'undefined') return 'light'
  try {
    return window.localStorage.getItem('crit-theme') === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export const AppModel = Schema.Struct({
  loading: Schema.Boolean,
  authRequired: Schema.Boolean,
  loginEmail: Schema.String,
  loginCode: Schema.String,
  loginCodeSent: Schema.Boolean,
  me: Schema.NullOr(MeView),
  items: Schema.Array(FeedItemView),
  channels: Schema.Array(Schema.String),
  agents: Schema.Array(Schema.String),
  owners: Schema.Array(Schema.String),
  // Feed filters & mobile nav
  needsReviewOnly: Schema.Boolean,
  channelFilter: Schema.NullOr(Schema.String),
  agentFilter: Schema.NullOr(Schema.String),
  ownerFilter: Schema.NullOr(Schema.String),
  searchQuery: Schema.String,
  mobileNavOpen: Schema.Boolean,
  // Card action menu & viewer shell
  menuSlug: Schema.NullOr(Schema.String),
  activeSlug: Schema.NullOr(Schema.String),
  commentsOpen: Schema.Boolean,
  shareOpen: Schema.Boolean,
  activeComments: Schema.Array(CommentView),
  selectedAnchor: Schema.NullOr(SelectedAnchorSchema),
  showResolvedComments: Schema.Boolean,
  confirmDeleteCommentId: Schema.NullOr(Schema.String),
  commentDraft: Schema.String,
  commentAttachment: Schema.NullOr(PendingCommentAttachmentSchema),
  reviewMode: Schema.Boolean,
  scrawlOpen: Schema.Boolean,
  voiceListening: Schema.Boolean,
  voiceLang: VoiceLangSchema,
  replyToId: Schema.NullOr(Schema.String),
  passwordDraft: Schema.String,
  createdLink: Schema.NullOr(CreatedLinkSchema),
  // Compose post dialog
  composeOpen: Schema.Boolean,
  composeTab: ComposeTabSchema,
  composeTitle: Schema.String,
  composeChannel: Schema.String,
  composeRefs: Schema.String,
  composeBody: Schema.String,
  composeAttachments: Schema.Array(ComposeAttachmentSchema),
  // Settings / MCP / Passkeys dialog
  mcpOpen: Schema.Boolean,
  mcpTab: McpTabSchema,
  tokens: Schema.Array(AgentTokenView),
  grants: Schema.Array(OAuthGrantView),
  passkeys: Schema.Array(PasskeyView),
  newPasskeyName: Schema.String,
  newAgentSlug: Schema.String,
  newAgentName: Schema.String,
  newAgentOwner: Schema.String,
  mintedAgent: Schema.NullOr(MintedAgentSchema),
  // Feedback
  theme: ThemeSchema,
  busy: Schema.Boolean,
  toast: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
})
export type AppModel = typeof AppModel.Type

export const AppMessage = UiSchema.TaggedEnum({
  RequiredAuth: {},
  ChangedLoginField: { field: Schema.Literals(['email', 'code']), value: Schema.String },
  ResetLoginCode: {},
  SubmittedEmailRequest: {},
  SentEmailCode: {},
  SubmittedEmailVerify: {},
  ClickedPasskeySignIn: {},
  SignedIn: {},
  ClickedLogout: {},
  LoggedOut: {},
  LoadedMe: { me: MeView },
  LoadedFeed: {
    items: Schema.Array(FeedItemView),
    channels: Schema.Array(Schema.String),
    agents: Schema.Array(Schema.String),
    owners: Schema.Array(Schema.String),
  },
  LoadedComments: { slug: Schema.String, comments: Schema.Array(CommentView) },
  LoadedTokens: { tokens: Schema.Array(AgentTokenView) },
  LoadedGrants: { grants: Schema.Array(OAuthGrantView) },
  LoadedPasskeys: { passkeys: Schema.Array(PasskeyView) },
  ChangedPasskeyName: { value: Schema.String },
  ClickedEnrollPasskey: {},
  EnrolledPasskey: {},
  ClickedRemovePasskey: { credentialId: Schema.String },
  RemovedPasskey: { credentialId: Schema.String },
  ClickedRevokeGrant: { grantId: Schema.String },
  RevokedGrant: { grantId: Schema.String },
  ToggledNeedsReview: {},
  SelectedChannel: { channel: Schema.NullOr(Schema.String) },
  SelectedAgent: { agent: Schema.NullOr(Schema.String) },
  SelectedOwner: { owner: Schema.NullOr(Schema.String) },
  ToggledMobileNav: {},
  ClosedMobileNav: {},
  ChangedSearch: { value: Schema.String },
  DebouncedSearchReady: { query: Schema.String },
  SubmittedSearch: {},
  ClearedFilters: {},
  ClickedRefresh: {},
  ToggledCardMenu: { slug: Schema.NullOr(Schema.String) },
  OpenedPost: { slug: Schema.String, openComments: Schema.Boolean },
  ClosedPost: {},
  SyncedFromUrl: { state: UrlState },
  ToggledCommentsDrawer: {},
  SelectedAnchorFromPage: { slug: Schema.String, anchor: Schema.String, anchorText: Schema.String },
  ClearedSelectedAnchor: {},
  ClickedFocusAnchor: { anchor: Schema.String },
  ToggledShowResolvedComments: {},
  ClickedDeleteComment: { slug: Schema.String, commentId: Schema.String },
  ToggledSharePanel: {},
  ClickedToggleReviewMode: {},
  ToggledScrawl: {},
  StartedHoldScrawl: {},
  ClosedScrawl: {},
  AutoPostScrawl: {
    base64: Schema.NullOr(Schema.String),
    contentType: Schema.Literals(['image/jpeg', 'image/png', 'image/webp']),
    anchorText: Schema.String,
    spokenText: Schema.String,
  },
  AttachScrawlDraft: {
    base64: Schema.String,
    contentType: Schema.Literals(['image/jpeg', 'image/png', 'image/webp']),
    anchorText: Schema.String,
  },
  UploadedCommentAttachment: { url: Schema.String, previewDataUrl: Schema.String, anchorText: Schema.String },
  RemovedCommentAttachment: {},
  ClickedToggleVoice: {},
  ChangedVoiceState: { listening: Schema.Boolean },
  ToggledVoiceLang: {},
  ChangedCommentDraft: { value: Schema.String },
  SelectedReplyTo: { id: Schema.NullOr(Schema.String) },
  SubmittedComment: {},
  AddedComment: { slug: Schema.String },
  ClickedToggleThreadStatus: {
    slug: Schema.String,
    commentId: Schema.String,
    status: Schema.Literals(['open', 'resolved']),
  },
  ClickedCopyHandoff: { slug: Schema.String },
  ClickedCopyText: { text: Schema.String, label: Schema.String },
  CopiedText: { label: Schema.String },
  ClickedVisibility: { slug: Schema.String, visibility: Visibility },
  ClickedCreateLink: { slug: Schema.String },
  CreatedLink: { slug: Schema.String, link: LinkResponse },
  DismissedCreatedLink: {},
  ClickedRevokeLinks: { slug: Schema.String },
  ChangedPasswordDraft: { value: Schema.String },
  SubmittedPassword: { slug: Schema.String },
  ClickedClearPassword: { slug: Schema.String },
  ClickedKeep: { slug: Schema.String, keep: Schema.Boolean },
  ClickedRemovePage: { slug: Schema.String },
  CompletedPageAction: { message: Schema.String, removedSlug: Schema.NullOr(Schema.String) },
  OpenedCompose: {},
  ClosedCompose: {},
  SelectedComposeTab: { tab: ComposeTabSchema },
  ChangedComposeField: { field: Schema.Literals(['title', 'channel', 'refs', 'body']), value: Schema.String },
  ClickedComposeFormat: { kind: ComposeFormatKind },
  ClickedAttachFile: {},
  AttachedComposeFiles: { files: Schema.Array(ComposeAttachmentSchema), body: Schema.String },
  RemovedComposeAttachment: { path: Schema.String },
  SubmittedCompose: {},
  CreatedPost: { slug: Schema.String },
  OpenedMcp: {},
  ClosedMcp: {},
  SelectedMcpTab: { tab: McpTabSchema },
  ChangedAgentField: { field: Schema.Literals(['slug', 'name', 'owner']), value: Schema.String },
  SubmittedMintToken: {},
  MintedToken: { minted: MintedAgentSchema },
  ClickedRevokeToken: { id: Schema.String },
  RevokedToken: { id: Schema.String },
  PressedShortcut: { key: Schema.Literals(['/', 'Escape', 'n']) },
  ToggledTheme: {},
  ClearedFeedback: {},
  FailedAction: { message: Schema.String },
})
export type AppMessage = typeof AppMessage.Type

export const initialModel = (url: UrlState = emptyUrlState): AppModel => ({
  loading: true,
  authRequired: false,
  loginEmail: '',
  loginCode: '',
  loginCodeSent: false,
  me: null,
  items: [],
  channels: [],
  agents: [],
  owners: [],
  needsReviewOnly: url.review,
  channelFilter: url.channel,
  agentFilter: url.agent,
  ownerFilter: url.owner,
  searchQuery: url.q,
  mobileNavOpen: false,
  menuSlug: null,
  activeSlug: url.post,
  commentsOpen: url.post !== null && url.comments,
  shareOpen: false,
  activeComments: [],
  selectedAnchor: null,
  showResolvedComments: false,
  confirmDeleteCommentId: null,
  commentDraft: '',
  commentAttachment: null,
  reviewMode: false,
  scrawlOpen: false,
  voiceListening: false,
  voiceLang: 'en-US',
  replyToId: null,
  passwordDraft: '',
  createdLink: null,
  composeOpen: false,
  composeTab: 'write',
  composeTitle: '',
  composeChannel: '',
  composeRefs: '',
  composeBody: '',
  composeAttachments: [],
  mcpOpen: false,
  mcpTab: 'oauth',
  tokens: [],
  grants: [],
  passkeys: [],
  newPasskeyName: '',
  newAgentSlug: '',
  newAgentName: '',
  newAgentOwner: '',
  mintedAgent: null,
  theme: readSavedTheme(),
  busy: false,
  toast: null,
  error: null,
})

export const urlStateOf = (model: AppModel): UrlState => ({
  post: model.activeSlug,
  comments: model.activeSlug !== null && model.commentsOpen,
  review: model.needsReviewOnly,
  channel: model.channelFilter,
  agent: model.agentFilter,
  owner: model.ownerFilter,
  q: model.searchQuery.trim(),
})

export const hasActiveFilters = (model: AppModel): boolean =>
  model.needsReviewOnly ||
  model.channelFilter !== null ||
  model.agentFilter !== null ||
  model.ownerFilter !== null ||
  model.searchQuery.trim() !== ''

/** Builds a concise 2-line handoff prompt so pointing another agent at any post takes one click. */
export const handoffPromptOf = (slug: string, origin: string): string =>
  `Review crit post "${slug}" (${origin}/${slug}/).\nRead it with MCP \`page_read({ "slug": "${slug}" })\` (or \`bun run --cwd apps/crit read ${slug}\`), add ideas via \`comment_add\`, or follow up with \`board_post\` referencing \`refs: ["${slug}"]\`.`

export const activeItemOf = (model: AppModel): FeedItemView | undefined =>
  model.activeSlug === null ? undefined : model.items.find((item) => item.slug === model.activeSlug)

export const relativeTime = (iso: string, nowMs: number = Date.now()): string => {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return iso.slice(0, 10)
  const diffSec = Math.max(0, Math.floor((nowMs - then) / 1000))
  if (diffSec < 60) return 'just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 14) return `${diffDay}d`
  return iso.slice(0, 10)
}
