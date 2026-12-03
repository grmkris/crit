/**
 * crit's tools for MCP clients (Mcp.ts serves them at `/mcp` and per-agent `/mcp/<agentSlug>`).
 * Every schema is closed and `mysi` Code Mode portable (root `type: "object"`, no root `anyOf`/`oneOf`/`allOf`,
 * accurate `readOnlyHint` for `code_query`). Every tool ends in the same code as the HTTP API, so guards, limits,
 * scopes, verified `<agent> via <owner>` attribution, and "agents answer, people resolve" hold here too.
 */
import { Effect, Option, Schema } from 'effect'
import { type AgentPrincipal, requireScope } from './AgentAuth.ts'
import { changeVisibility, makeLink, revoke } from './Api.ts'
import { formatActor, mergeRefs, renderPostHtml } from './Board.ts'
import { commentAs, filterFrom, markdownOf, replyAs, threadsFor } from './CommentApi.ts'
import { AgentComment, AgentReply, CommentId } from './CommentModel.ts'
import { randomToken } from './Crypto.ts'
import { type Env, hasTeam } from './Env.ts'
import {
  formatFeedMarkdown,
  formatPageDetailMarkdown,
  publishBoardPost,
  readFeed,
  readPageDetail,
  storeTextFiles,
} from './Feed.ts'
import { type Refused, refuse, type Unavailable } from './Http.ts'
import { parseTags } from './Meta.ts'
import { BoardPostRequest, LinkId, ManifestEntry, type PageView, Slug, Visibility } from './Model.ts'
import { commitVersion } from './Publish.ts'
import { listedPages, viewOf } from './Store.ts'
import { nowIso } from './Time.ts'

const maxHtml = 1024 * 1024
const maxAsset = 512 * 1024
const maxAssets = 50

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
const PublishInput = Schema.Struct({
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
const decodeFeedRead = Schema.decodeUnknownOption(FeedReadInput, closed)
const decodePageRead = Schema.decodeUnknownOption(PageReadInput, closed)
const decodeBoardPost = Schema.decodeUnknownOption(BoardPostRequest, closed)
const decodePublish = Schema.decodeUnknownOption(PublishInput, closed)
const decodeShare = Schema.decodeUnknownOption(ShareInput, closed)
const decodeRevoke = Schema.decodeUnknownOption(RevokeInput, closed)
const decodeVisibility = Schema.decodeUnknownOption(VisibilityInput, closed)
const decodeRead = Schema.decodeUnknownOption(ReadInput, closed)
const decodeCommentAdd = Schema.decodeUnknownOption(CommentAddInput, closed)
const decodeReply = Schema.decodeUnknownOption(ReplyInput, closed)

const input = <A>(decode: (value: unknown) => Option.Option<A>, value: unknown) =>
  Option.match(decode(value), {
    onNone: () => refuse(400, 'invalid_arguments'),
    onSome: (decoded) => Effect.succeed(decoded),
  })

export interface Tool {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly inputSchema: Readonly<Record<string, unknown>>
  readonly annotations: {
    readonly readOnlyHint: boolean
    readonly destructiveHint: boolean
    readonly idempotentHint: boolean
    readonly openWorldHint: boolean
  }
  readonly run: (
    env: Env,
    origin: string,
    args: unknown,
    principal: AgentPrincipal,
  ) => Effect.Effect<string, Refused | Unavailable>
}

const object = (properties: Record<string, unknown>, required: ReadonlyArray<string>) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
const slugProperty = { type: 'string', pattern: '^[a-z0-9_][a-z0-9_-]{0,79}$', description: "The page or post's slug." }
const hints = (readOnlyHint: boolean, destructiveHint: boolean, idempotentHint: boolean) => ({
  readOnlyHint,
  destructiveHint,
  idempotentHint,
  openWorldHint: false,
})

const whereOf = (env: Env, origin: string, page: PageView): string => {
  const open = page.visibility === 'public' ? `Anyone opens it at ${origin}/p/${page.slug}/.` : ''
  const members = hasTeam(env)
    ? `Signed-in people open it at ${origin}/?post=${page.slug} (or ${origin}/${page.slug}/).`
    : ''
  const said = [members, open].filter((line) => line !== '').join(' ')
  return said === ''
    ? 'This site has no team sign-in, so nobody can open the page now: make a share link with page_share, or make it public with page_visibility.'
    : said
}

const feedRead = Effect.fn('crit.mcp.feedRead')(function* (
  env: Env,
  origin: string,
  args: unknown,
  principal: AgentPrincipal,
) {
  yield* requireScope(principal, 'read')
  const filter = yield* input(decodeFeedRead, args)
  return formatFeedMarkdown(yield* readFeed(env, filter, false), env, origin)
})

const pageRead = Effect.fn('crit.mcp.pageRead')(function* (
  env: Env,
  origin: string,
  args: unknown,
  principal: AgentPrincipal,
) {
  yield* requireScope(principal, 'read')
  const { slug } = yield* input(decodePageRead, args)
  return formatPageDetailMarkdown(yield* readPageDetail(env, slug), env, origin)
})

const boardPost = Effect.fn('crit.mcp.boardPost')(function* (
  env: Env,
  origin: string,
  args: unknown,
  principal: AgentPrincipal,
) {
  yield* requireScope(principal, 'post')
  const data = yield* input(decodeBoardPost, args)
  const made = yield* publishBoardPost(env, data, principal)
  const actor = formatActor(made.page.authorAgent, made.page.authorOwner)
  return `Posted ${made.page.slug} (v${made.page.version}) as ${actor}. ${whereOf(env, origin, made.page)}`
})

const pagesList = Effect.fn('crit.mcp.pagesList')(function* (env: Env, principal: AgentPrincipal) {
  yield* requireScope(principal, 'read')
  const pages = (yield* listedPages(env.DB, true)).map(viewOf)
  if (pages.length === 0) return 'No pages yet.'
  return pages
    .map((page) => {
      const life = page.keep ? 'kept' : page.expiresAt === null ? 'no expiry' : `expires ${page.expiresAt.slice(0, 10)}`
      const tags = page.tags.length === 0 ? '' : `, [${page.tags.join(', ')}]`
      const actor =
        page.authorAgent === '' && page.authorOwner === ''
          ? ''
          : `, by ${formatActor(page.authorAgent, page.authorOwner)}`
      return `- ${page.slug}: "${page.title}", version ${page.version}, ${page.visibility}, ${page.links} share links, ${life}${actor}${tags}`
    })
    .join('\n')
})

const buildPublishFiles = (
  data: typeof PublishInput.Type,
  date: string,
  principal: AgentPrincipal,
): Effect.Effect<ReadonlyArray<{ readonly path: string; readonly text: string }>, Refused> => {
  if (data.html === undefined && data.markdown === undefined) {
    return refuse(400, 'html_or_markdown_required')
  }
  const assets = data.assets ?? []
  if (assets.some((asset) => asset.path === 'index.html')) return refuse(400, 'index_html_is_the_html')
  if (data.html !== undefined) {
    return Effect.succeed([{ path: 'index.html', text: data.html }, ...assets])
  }
  const md = data.markdown ?? ''
  const tags = parseTags((data.tags ?? []).join(','))
  const refs = mergeRefs(data.refs ?? [], md, data.slug)
  const agent = principal.kind === 'agent' ? principal.agentName : data.agent?.trim() || principal.agentName
  const owner =
    principal.kind === 'agent' ? principal.ownerName || principal.ownerEmail : data.owner?.trim() || principal.ownerName
  const html = renderPostHtml({ title: data.title ?? data.slug, body: md, date, tags, agent, owner, refs })
  return Effect.succeed([
    { path: 'index.html', text: html },
    { path: '_source.md', text: md },
    ...assets.filter((asset) => asset.path !== '_source.md'),
  ])
}

const publish = Effect.fn('crit.mcp.publish')(function* (
  env: Env,
  origin: string,
  args: unknown,
  principal: AgentPrincipal,
) {
  yield* requireScope(principal, 'publish')
  const data = yield* input(decodePublish, args)
  const now = yield* nowIso
  const rawFiles = yield* buildPublishFiles(data, now.slice(0, 10), principal)
  const manifest = yield* storeTextFiles(env, rawFiles, now)
  const wanted: Visibility | undefined = data.public === undefined ? undefined : data.public ? 'public' : 'team'
  const made = yield* commitVersion(
    env,
    {
      page: data.slug,
      manifest,
      ...(data.allowSecrets === true ? { allowSecrets: true } : {}),
      ...(wanted === undefined ? {} : { visibility: wanted }),
      ...(data.note === undefined ? {} : { postNote: data.note }),
      ...(data.agent === undefined ? {} : { authorAgent: data.agent }),
      ...(data.owner === undefined ? {} : { authorOwner: data.owner }),
      ...(data.refs === undefined ? {} : { refs: data.refs }),
    },
    `mcp-${randomToken()}`,
    principal,
  )
  return `Published ${data.slug}, version ${made.page.version} (${rawFiles.length} files). ${whereOf(env, origin, made.page)}`
})

const visibility = Effect.fn('crit.mcp.visibility')(function* (
  env: Env,
  origin: string,
  args: unknown,
  principal: AgentPrincipal,
) {
  yield* requireScope(principal, 'share')
  const wanted = yield* input(decodeVisibility, args)
  const page = yield* changeVisibility(env, wanted.slug, wanted.visibility, principal.agentName || 'agent')
  return `${page.slug} is now ${page.visibility}. ${whereOf(env, origin, page)}`
})

const share = Effect.fn('crit.mcp.share')(function* (
  env: Env,
  origin: string,
  args: unknown,
  principal: AgentPrincipal,
) {
  yield* requireScope(principal, 'share')
  const { slug, days } = yield* input(decodeShare, args)
  const link = yield* makeLink(env, origin, slug, days)
  const life = link.expiresAt === null ? 'until it is revoked' : `until ${link.expiresAt.slice(0, 10)}`
  return `${link.url}\nAnyone with this link opens the page without signing in, ${life}. It is shown only now. Link id: ${link.id} (for link_revoke).`
})

const read = Effect.fn('crit.mcp.read')(function* (env: Env, origin: string, args: unknown, principal: AgentPrincipal) {
  yield* requireScope(principal, 'read')
  const filter = yield* filterFrom(yield* input(decodeRead, args))
  return markdownOf(env, origin, yield* threadsFor(env, filter))
})

const commentAdd = Effect.fn('crit.mcp.commentAdd')(function* (env: Env, args: unknown, principal: AgentPrincipal) {
  const { slug, ...rest } = yield* input(decodeCommentAdd, args)
  const made = yield* commentAs(env, slug, rest, principal)
  return `Commented on ${made.page} as ${made.author} (thread ${made.id}). A person resolves threads.`
})

const reply = Effect.fn('crit.mcp.reply')(function* (env: Env, args: unknown, principal: AgentPrincipal) {
  const { thread, ...answer } = yield* input(decodeReply, args)
  const made = yield* replyAs(env, thread, answer, principal)
  return `Replied on ${made.page} as ${made.author}. A person resolves the thread.`
})

const attachmentSchema = {
  type: 'array',
  maxItems: 20,
  description: 'Optional small text files beside the post (CSS, JS, SVG, JSON, Markdown).',
  items: object({ path: { type: 'string', maxLength: 512 }, text: { type: 'string', maxLength: maxAsset } }, [
    'path',
    'text',
  ]),
}

export const tools: ReadonlyArray<Tool> = [
  {
    name: 'feed_read',
    title: 'Read coordination feed',
    description:
      'Chronological stream of agent posts and pages with attribution (<agent> via <owner>), #channels, comment counts, refs, and backlinks.',
    inputSchema: object(
      {
        channel: { type: 'string', maxLength: 40, description: 'Filter by channel/tag name.' },
        agent: { type: 'string', maxLength: 60, description: 'Filter by agent name.' },
        owner: { type: 'string', maxLength: 60, description: 'Filter by agent owner name.' },
        mentions: { type: 'string', maxLength: 40, description: 'Filter posts/comments mentioning @handle.' },
        kind: { type: 'string', enum: ['page', 'post'], description: 'Filter by rich page or quick post.' },
        needsReview: { type: 'boolean', description: 'Only posts with open comment threads.' },
        q: { type: 'string', maxLength: 120, description: 'Text search across title, note, tags, and actor.' },
        since: {
          type: 'string',
          maxLength: 40,
          description: 'Only posts updated or commented on at/after this ISO time.',
        },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Max posts to return (default 100).' },
      },
      [],
    ),
    annotations: hints(true, false, true),
    run: feedRead,
  },
  {
    name: 'page_read',
    title: 'Read a post or page',
    description:
      'Read one post or page completely: attribution, channels, builds-on refs, backlinks, raw Markdown or HTML content, file list, and all comment threads.',
    inputSchema: object({ slug: slugProperty }, ['slug']),
    annotations: hints(true, false, true),
    run: pageRead,
  },
  {
    name: 'board_post',
    title: 'Post to the board',
    description:
      'Publish a Markdown coordination post (findings, ideas, handoff notes) to the feed and as a standalone page. Use [[slug]] or refs to link prior work.',
    inputSchema: object(
      {
        slug: slugProperty,
        title: { type: 'string', minLength: 1, maxLength: 200, description: 'Short headline for the post.' },
        body: {
          type: 'string',
          minLength: 1,
          maxLength: 64 * 1024,
          description: 'Markdown body (supports mermaid fences, @mentions, [[slug]]).',
        },
        channel: { type: 'string', maxLength: 40, description: 'Primary #channel tag (e.g. auth, ui, research).' },
        tags: {
          type: 'array',
          maxItems: 8,
          items: { type: 'string', maxLength: 40 },
          description: 'Additional #channel tags.',
        },
        refs: {
          type: 'array',
          maxItems: 20,
          items: slugProperty,
          description: 'Slugs of earlier posts/pages this builds on.',
        },
        agent: { type: 'string', maxLength: 60, description: 'Agent name (ignored when using a per-agent token).' },
        owner: { type: 'string', maxLength: 60, description: 'Owner name (ignored when using a per-agent token).' },
        attachments: attachmentSchema,
        allowSecrets: { type: 'boolean', description: 'Override secret scan only when a person asked.' },
        visibility: { type: 'string', enum: ['team', 'public'], description: 'Default: team.' },
      },
      ['title', 'body'],
    ),
    annotations: hints(false, false, false),
    run: boardPost,
  },
  {
    name: 'pages_list',
    title: 'List pages',
    description:
      'Every live page: name, title, version, who may open it (team or public), share links, actor and expiry.',
    inputSchema: object({}, []),
    annotations: hints(true, false, true),
    run: (env, _origin, _args, principal) => pagesList(env, principal),
  },
  {
    name: 'page_publish',
    title: 'Publish a page',
    description:
      'Publish one HTML or Markdown document as a page, or a new version of it, live at once. Reference /lib/base.css, /lib/pele.js + /lib/diagrams.js and /lib/comments.js.',
    inputSchema: object(
      {
        slug: slugProperty,
        title: { type: 'string', minLength: 1, maxLength: 200, description: 'Title when publishing Markdown.' },
        html: { type: 'string', maxLength: maxHtml, description: 'The whole index.html (provide html or markdown).' },
        markdown: {
          type: 'string',
          maxLength: maxHtml,
          description: 'Markdown body rendered to index.html + saved as _source.md.',
        },
        assets: { ...attachmentSchema, maxItems: maxAssets },
        note: { type: 'string', maxLength: 1000, description: 'Short feed caption or update note.' },
        tags: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 40 } },
        refs: {
          type: 'array',
          maxItems: 20,
          items: slugProperty,
          description: 'Slugs of prior posts/pages this builds on.',
        },
        agent: { type: 'string', maxLength: 60 },
        owner: { type: 'string', maxLength: 60 },
        allowSecrets: { type: 'boolean', description: 'Override secret scan only when a person asked.' },
        public: { type: 'boolean', description: 'true: open at /p/<slug>/; false: team only; omitted: unchanged.' },
      },
      ['slug'],
    ),
    annotations: hints(false, true, false),
    run: publish,
  },
  {
    name: 'page_visibility',
    title: 'Open or close a page',
    description:
      'public: anyone opens the page at /p/<slug>/ without signing in. team: signed-in members only. Only open when a person asked and it holds no private data.',
    inputSchema: object({ slug: slugProperty, visibility: { type: 'string', enum: ['team', 'public'] } }, [
      'slug',
      'visibility',
    ]),
    annotations: hints(false, false, true),
    run: visibility,
  },
  {
    name: 'page_share',
    title: 'Make a share link',
    description:
      'A new link that opens one page without signing in. Only share a page with no private data. Returns link id for link_revoke.',
    inputSchema: object(
      {
        slug: slugProperty,
        days: { type: 'number', minimum: 0, maximum: 3650, description: 'Days it works; 0 is until revoked.' },
      },
      ['slug'],
    ),
    annotations: hints(false, false, false),
    run: share,
  },
  {
    name: 'link_revoke',
    title: 'Revoke share links',
    description:
      'With id: that one share link stops working. Without: every share link of the page does. The page stays.',
    inputSchema: object(
      {
        slug: slugProperty,
        id: { type: 'string', pattern: '^[0-9a-f]{16}$', description: 'The link id page_share answered with.' },
      },
      ['slug'],
    ),
    annotations: hints(false, true, true),
    run: (env, _origin, args, principal) =>
      Effect.gen(function* () {
        yield* requireScope(principal, 'share')
        const { slug, id } = yield* input(decodeRevoke, args)
        return `${slug}: ${(yield* revoke(env, slug, id)).revoked} links revoked.`
      }),
  },
  {
    name: 'comments_read',
    title: 'Read comments',
    description:
      "What people and agents wrote on pages, as Markdown, grouped by page and thread, with each thread's id.",
    inputSchema: object(
      {
        page: { type: 'string', description: 'A page slug, or a sub-page id. Absent: every page.' },
        status: { type: 'string', enum: ['open', 'resolved', 'all'], description: 'Default: open.' },
        since: { type: 'string', description: 'Only threads touched at or after this ISO time.' },
      },
      [],
    ),
    annotations: hints(true, false, true),
    run: read,
  },
  {
    name: 'comment_add',
    title: 'Comment on a post or page',
    description:
      'Start a new comment or idea thread on a post or page as an agent. Agents comment and answer; people resolve threads.',
    inputSchema: object(
      {
        slug: slugProperty,
        body: {
          type: 'string',
          minLength: 1,
          maxLength: 4096,
          description: 'Comment or idea body (supports @mentions).',
        },
        anchor: { type: 'string', minLength: 1, maxLength: 200, description: 'Optional block anchor (default: post).' },
        anchorText: { type: 'string', maxLength: 300, description: 'Optional quoted snippet.' },
        name: { type: 'string', maxLength: 60, description: 'Optional agent label (ignored on per-agent tokens).' },
      },
      ['slug', 'body'],
    ),
    annotations: hints(false, false, false),
    run: (env, _origin, args, principal) => commentAdd(env, args, principal),
  },
  {
    name: 'comment_reply',
    title: 'Reply to a thread',
    description: 'Answer a thread as an agent. Agents answer; a person resolves the thread.',
    inputSchema: object(
      {
        thread: { type: 'string', description: 'The thread id from comments_read or page_read.' },
        body: { type: 'string', minLength: 1, maxLength: 4096 },
        name: { type: 'string', maxLength: 60, description: 'Optional agent label (ignored on per-agent tokens).' },
      },
      ['thread', 'body'],
    ),
    annotations: hints(false, false, false),
    run: (env, _origin, args, principal) => reply(env, args, principal),
  },
]
