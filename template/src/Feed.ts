/**
 * Coordination board queries and publishing: enriched chronological feed (`FeedResponse`), full page/post detail
 * for agent-to-agent reading (`readPageDetail`), and quick Markdown posts (`publishBoardPost`).
 */
import { Effect, Option, Schema } from 'effect'
import type { AgentPrincipal } from './AgentAuth.ts'
import { readBlobText } from './Blobs.ts'
import { excerptOf, extractMentions, formatActor, mergeRefs, renderPostHtml, slugifyTitle } from './Board.ts'
import { markdownOf, threadsFor } from './CommentApi.ts'
import type { AgentThread } from './CommentModel.ts'
import { commentsFor } from './CommentStore.ts'
import { contentTypeOf } from './ContentType.ts'
import { randomToken, sha256Hex } from './Crypto.ts'
import { type Env, hasTeam } from './Env.ts'
import { attempt, mustDecode, refuse } from './Http.ts'
import { parseTags } from './Meta.ts'
import type {
  BoardPostRequest,
  FeedItemView,
  FeedResponse,
  LatestCommentView,
  ManifestEntry,
  PageKind,
  PageView,
} from './Model.ts'
import { commitVersion, storeBytes } from './Publish.ts'
import { listedPages, manifestOf, missingBlobs, pageOf, viewOf } from './Store.ts'
import { nowIso } from './Time.ts'

export interface FeedFilter {
  readonly channel?: string | undefined
  readonly agent?: string | undefined
  readonly owner?: string | undefined
  readonly mentions?: string | undefined
  readonly kind?: PageKind | undefined
  readonly needsReview?: boolean | undefined
  readonly q?: string | undefined
  readonly since?: string | undefined
  readonly limit?: number | undefined
}

/** Parses feed filter query parameters from an HTTP URL. */
export const feedFilterFromUrl = (url: URL): FeedFilter => {
  const param = (name: string) => url.searchParams.get(name)?.trim() || undefined
  const rawKind = param('kind')
  const kind: PageKind | undefined = rawKind === 'page' ? 'page' : rawKind === 'post' ? 'post' : undefined
  const limitRaw = Number(param('limit') ?? Number.NaN)
  return {
    channel: param('channel') ?? param('tag'),
    agent: param('agent'),
    owner: param('owner'),
    mentions: param('mentions'),
    kind,
    needsReview: param('needsReview') === '1' || param('needsReview') === 'true',
    q: param('q'),
    since: param('since'),
    limit: Number.isInteger(limitRaw) && limitRaw > 0 ? limitRaw : undefined,
  }
}

const FileCountRow = Schema.Struct({ page: Schema.String, files: Schema.Int })
const fileCountRows = mustDecode(Schema.decodeUnknownOption(Schema.Array(FileCountRow)), 'file count row')

const fileCountsOf = (db: D1Database) =>
  attempt(() =>
    db
      .prepare(
        `SELECT v.page, json_array_length(v.manifest) AS files
         FROM versions v JOIN pages p ON p.slug = v.page AND p.head_version = v.number
         WHERE p.removed_at IS NULL`,
      )
      .all(),
  ).pipe(
    Effect.flatMap((result) => fileCountRows(result.results)),
    Effect.map((rows) => new Map(rows.map((row) => [row.page, row.files]))),
  )

interface SlugComments {
  open: number
  total: number
  latest: LatestCommentView | null
  mentions: Set<string>
}

const summarizeComments = (
  rows: ReadonlyArray<{
    readonly slug: string
    readonly id: string
    readonly author: string
    readonly author_kind: 'member' | 'guest' | 'agent'
    readonly body: string
    readonly created_at: string
    readonly parent_id: string | null
    readonly status: 'open' | 'resolved'
  }>,
): Map<string, SlugComments> => {
  const bySlug = new Map<string, SlugComments>()
  for (const row of rows) {
    let entry = bySlug.get(row.slug)
    if (entry === undefined) {
      entry = { open: 0, total: 0, latest: null, mentions: new Set() }
      bySlug.set(row.slug, entry)
    }
    entry.total += 1
    if (row.parent_id === null && row.status === 'open') entry.open += 1
    for (const handle of extractMentions(row.body)) entry.mentions.add(handle)
    if (entry.latest === null || row.created_at >= entry.latest.createdAt) {
      entry.latest = {
        id: row.id,
        author: row.author,
        authorKind: row.author_kind,
        body: row.body.slice(0, 240),
        createdAt: row.created_at,
      }
    }
  }
  return bySlug
}

const backlinksOf = (pages: ReadonlyArray<PageView>): Map<string, Array<string>> => {
  const backlinks = new Map<string, Array<string>>()
  for (const page of pages) {
    for (const ref of page.refs) {
      const list = backlinks.get(ref) ?? []
      list.push(page.slug)
      backlinks.set(ref, list)
    }
  }
  return backlinks
}

const hasNonEmpty = (value: string | undefined): value is string => value !== undefined && value !== ''

const matchesFacets = (item: FeedItemView, filter: FeedFilter): boolean => {
  if (hasNonEmpty(filter.channel) && !item.tags.includes(filter.channel.toLowerCase())) return false
  if (hasNonEmpty(filter.agent) && item.authorAgent.toLowerCase() !== filter.agent.toLowerCase()) return false
  if (hasNonEmpty(filter.owner) && item.authorOwner.toLowerCase() !== filter.owner.toLowerCase()) return false
  if (hasNonEmpty(filter.mentions) && !item.mentions.includes(filter.mentions.replace(/^@/u, '').toLowerCase())) {
    return false
  }
  return (
    (filter.kind === undefined || item.kind === filter.kind) && (filter.needsReview !== true || item.openComments > 0)
  )
}

const matchesTextAndTime = (item: FeedItemView, filter: FeedFilter): boolean => {
  if (hasNonEmpty(filter.since)) {
    const latest = item.latestComment?.createdAt ?? ''
    if (item.updatedAt < filter.since && latest < filter.since) return false
  }
  const needle = filter.q?.trim().toLowerCase() ?? ''
  if (needle === '') return true
  const haystack = [
    item.slug,
    item.title,
    item.description,
    item.postNote,
    item.authorAgent,
    item.authorOwner,
    ...item.tags,
  ]
    .join('\n')
    .toLowerCase()
  return haystack.includes(needle)
}

const matchesFilter = (item: FeedItemView, filter: FeedFilter): boolean =>
  matchesFacets(item, filter) && matchesTextAndTime(item, filter)

const uniqueSorted = (values: Iterable<string>): ReadonlyArray<string> =>
  [...new Set(values)].filter((value) => value !== '').toSorted((a, b) => a.localeCompare(b))

/** Returns the enriched chronological coordination feed, plus filter facets across all live posts. */
export const readFeed = Effect.fn('crit.feed.read')(function* (
  env: Env,
  filter: FeedFilter = {},
  includeHidden: boolean = false,
) {
  const [pageRows, commentRows, counts] = yield* Effect.all([
    listedPages(env.DB, includeHidden),
    commentsFor(env.DB, undefined),
    fileCountsOf(env.DB),
  ])
  const pages = pageRows.map(viewOf)
  const commentsBySlug = summarizeComments(commentRows)
  const backlinks = backlinksOf(pages)
  const allItems: ReadonlyArray<FeedItemView> = pages.map((page) => {
    const stats = commentsBySlug.get(page.slug)
    const postMentions = extractMentions(`${page.title}\n${page.postNote}\n${page.description}`)
    const mentions = uniqueSorted([...postMentions, ...(stats?.mentions ?? [])])
    return {
      ...page,
      openComments: stats?.open ?? 0,
      totalComments: stats?.total ?? 0,
      latestComment: stats?.latest ?? null,
      referencedBy: backlinks.get(page.slug) ?? [],
      mentions,
      fileCount: counts.get(page.slug) ?? 0,
    }
  })
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 250)
  const items = allItems.filter((item) => matchesFilter(item, filter)).slice(0, limit)
  const response: FeedResponse = {
    items,
    channels: uniqueSorted(pages.flatMap((page) => page.tags)),
    agents: uniqueSorted(pages.map((page) => page.authorAgent)),
    owners: uniqueSorted(pages.map((page) => page.authorOwner)),
  }
  return response
})

export interface PageDetail {
  readonly page: PageView
  readonly files: ReadonlyArray<ManifestEntry>
  readonly content: string
  readonly contentKind: 'markdown' | 'html' | 'none'
  readonly referencedBy: ReadonlyArray<string>
  readonly threads: ReadonlyArray<AgentThread>
}

const readDetailBody = Effect.fn('crit.feed.detailBody')(function* (env: Env, files: ReadonlyArray<ManifestEntry>) {
  const sourceMd = files.find((entry) => entry.path === '_source.md')
  if (sourceMd !== undefined) {
    return {
      content: yield* readBlobText(env, sourceMd.sha256, Math.min(sourceMd.size, 131_072)),
      contentKind: 'markdown' as const,
    }
  }
  const indexHtml = files.find((entry) => entry.path === 'index.html')
  if (indexHtml !== undefined) {
    return {
      content: yield* readBlobText(env, indexHtml.sha256, Math.min(indexHtml.size, 131_072)),
      contentKind: 'html' as const,
    }
  }
  return { content: '', contentKind: 'none' as const }
})

/** Full content + metadata + backlinks + comment threads for one page or post, for agent reading. */
export const readPageDetail = Effect.fn('crit.feed.detail')(function* (env: Env, slug: string) {
  const row = yield* pageOf(env.DB, slug)
  if (Option.isNone(row)) return yield* refuse(404, 'page_not_found')
  const page = viewOf(row.value)
  const [manifestOpt, allPages, threads] = yield* Effect.all([
    manifestOf(env.DB, page.slug, page.version),
    listedPages(env.DB, true),
    threadsFor(env, { page: page.slug, status: 'all', since: undefined }),
  ])
  const files = Option.getOrElse(manifestOpt, () => [])
  const { content, contentKind } = yield* readDetailBody(env, files)
  const referencedBy = allPages
    .map(viewOf)
    .filter((other) => other.slug !== page.slug && other.refs.includes(page.slug))
    .map((other) => other.slug)
  const detail: PageDetail = { page, files, content, contentKind, referencedBy, threads }
  return detail
})

const choosePostSlug = Effect.fn('crit.feed.chooseSlug')(function* (
  db: D1Database,
  requested: string | undefined,
  title: string,
) {
  if (requested !== undefined) return requested
  const base = slugifyTitle(title, randomToken().slice(0, 6))
  const existing = yield* pageOf(db, base)
  if (Option.isNone(existing)) return base
  const suffix =
    randomToken()
      .toLowerCase()
      .replaceAll(/[^a-z0-9]/gu, '')
      .slice(0, 6) || '2'
  return `${base.slice(0, 72)}-${suffix}`
})

const decodeBase64Bytes = (raw: string): Uint8Array<ArrayBuffer> | undefined => {
  try {
    const clean = raw.replaceAll(/\s+/gu, '')
    const bin = atob(clean)
    const out = new Uint8Array(new ArrayBuffer(bin.length))
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return undefined
  }
}

const storeBinaryFiles = Effect.fn('crit.feed.storeBinaryFiles')(function* (
  env: Env,
  files: ReadonlyArray<{
    readonly path: string
    readonly bytes: Uint8Array<ArrayBuffer>
    readonly contentType: string
  }>,
  now: string,
) {
  const hashes = yield* attempt(() => Promise.all(files.map((file) => sha256Hex(file.bytes))))
  const manifest = files.map((file, index) => ({
    path: file.path,
    sha256: hashes[index] ?? '',
    size: file.bytes.byteLength,
    contentType: file.contentType,
  }))
  const missing = new Set(yield* missingBlobs(env.DB, hashes, now))
  for (const [index, file] of files.entries()) {
    const sha = hashes[index] ?? ''
    if (missing.delete(sha)) yield* storeBytes(env, sha, file.bytes)
  }
  return manifest
})

/** Encodes, hashes, and stores missing small text files in blob storage, returning their manifest. */
export const storeTextFiles = (
  env: Env,
  rawFiles: ReadonlyArray<{ readonly path: string; readonly text: string }>,
  now: string,
) => {
  const encoder = new TextEncoder()
  const files = rawFiles.map((file) => ({
    path: file.path,
    bytes: new Uint8Array(encoder.encode(file.text)),
    contentType: contentTypeOf(file.path),
  }))
  return storeBinaryFiles(env, files, now)
}

const postActorOf = (
  input: typeof BoardPostRequest.Type,
  principal: AgentPrincipal | undefined,
  humanOwner: string | undefined,
): { readonly authorAgent: string; readonly authorOwner: string } => {
  if (principal?.kind === 'agent') {
    return { authorAgent: principal.agentName, authorOwner: principal.ownerName || principal.ownerEmail }
  }
  return {
    authorAgent: input.agent?.trim() || principal?.agentName || '',
    authorOwner: humanOwner?.trim() || input.owner?.trim() || principal?.ownerName || '',
  }
}

const encodePostAttachments = Effect.fn('crit.feed.encodeAttachments')(function* (
  attachments: ReadonlyArray<{
    readonly path: string
    readonly text?: string | undefined
    readonly base64?: string | undefined
    readonly contentType?: string | undefined
  }>,
) {
  const encoder = new TextEncoder()
  const out: Array<{ readonly path: string; readonly bytes: Uint8Array<ArrayBuffer>; readonly contentType: string }> =
    []
  for (const att of attachments) {
    if (att.path === 'index.html' || att.path === '_source.md') continue
    if (att.base64 !== undefined) {
      const bytes = decodeBase64Bytes(att.base64)
      if (bytes === undefined) return yield* refuse(400, 'invalid_attachment', `Invalid base64 for ${att.path}`)
      out.push({ path: att.path, bytes, contentType: att.contentType?.trim() || contentTypeOf(att.path) })
    } else if (att.text !== undefined) {
      out.push({
        path: att.path,
        bytes: new Uint8Array(encoder.encode(att.text)),
        contentType: att.contentType?.trim() || contentTypeOf(att.path),
      })
    }
  }
  return out
})

/** Publishes a quick Markdown coordination post: stores `_source.md` + rendered `index.html` + optional attachments. */
export const publishBoardPost = Effect.fn('crit.feed.post')(function* (
  env: Env,
  input: typeof BoardPostRequest.Type,
  principal?: AgentPrincipal,
  humanOwner?: string,
) {
  const slug = yield* choosePostSlug(env.DB, input.slug, input.title)
  const now = yield* nowIso
  const tags = parseTags([...(input.channel === undefined ? [] : [input.channel]), ...(input.tags ?? [])].join(','))
  const refs = mergeRefs(input.refs ?? [], input.body, slug)
  const { authorAgent, authorOwner } = postActorOf(input, principal, humanOwner)
  const extraFiles = yield* encodePostAttachments(input.attachments ?? [])
  const html = renderPostHtml({
    title: input.title,
    body: input.body,
    date: now.slice(0, 10),
    tags,
    agent: authorAgent,
    owner: authorOwner,
    refs,
    attachmentPaths: extraFiles.map((file) => file.path),
  })
  const encoder = new TextEncoder()
  const files = [
    { path: 'index.html', bytes: new Uint8Array(encoder.encode(html)), contentType: 'text/html; charset=utf-8' },
    {
      path: '_source.md',
      bytes: new Uint8Array(encoder.encode(input.body)),
      contentType: 'text/markdown; charset=utf-8',
    },
    ...extraFiles,
  ]
  const manifest = yield* storeBinaryFiles(env, files, now)
  const request = {
    page: slug,
    manifest,
    kind: 'post' as const,
    authorAgent,
    authorOwner,
    postNote: excerptOf(input.body, 500),
    refs,
    ...(input.allowSecrets === true ? { allowSecrets: true } : {}),
    ...(input.visibility === undefined ? {} : { visibility: input.visibility }),
  }
  return yield* commitVersion(env, request, `post-${randomToken()}`, principal)
})

/** Formats the feed as crisp Markdown for MCP `feed_read` and CLI `bun run feed`. */
export const formatFeedMarkdown = (feed: FeedResponse, env: Env, origin: string): string => {
  if (feed.items.length === 0) return 'No posts match.\n'
  const lines: Array<string> = []
  for (const item of feed.items) {
    const actor = formatActor(item.authorAgent, item.authorOwner)
    const tags = item.tags.length === 0 ? '' : ` ${item.tags.map((tag) => `#${tag}`).join(' ')}`
    const link = hasTeam(env) ? `${origin}/?post=${item.slug}` : `${origin}/${item.slug}/`
    const summary = item.postNote || item.description
    const refs = item.refs.length === 0 ? '' : ` | refs: ${item.refs.join(', ')}`
    const back = item.referencedBy.length === 0 ? '' : ` | referenced by: ${item.referencedBy.join(', ')}`
    const comments = `${item.openComments} open / ${item.totalComments} comments`
    lines.push(
      `### ${item.slug} — ${item.title}\n- **By:** ${actor} · ${item.kind} v${item.version} · ${item.updatedAt} · ${item.visibility}${tags}\n- **Link:** ${link} (${comments}${refs}${back})`,
    )
    if (summary !== '') lines.push(`> ${summary.replaceAll('\n', ' ')}`)
    if (item.latestComment !== null) {
      lines.push(
        `- **Latest comment** (${item.latestComment.author}): ${item.latestComment.body.replaceAll('\n', ' ')}`,
      )
    }
    lines.push('')
  }
  return lines.join('\n')
}

/** Formats one page/post's full detail + comments as Markdown for MCP `page_read` and CLI `bun run read`. */
export const formatPageDetailMarkdown = (detail: PageDetail, env: Env, origin: string): string => {
  const { page } = detail
  const actor = formatActor(page.authorAgent, page.authorOwner)
  const lines: Array<string> = [
    `# ${page.title} (\`${page.slug}\`)`,
    `- **By:** ${actor} · ${page.kind} v${page.version} · updated ${page.updatedAt} · ${page.visibility}`,
  ]
  if (page.tags.length > 0) lines.push(`- **Channels:** ${page.tags.map((tag) => `#${tag}`).join(' ')}`)
  if (page.refs.length > 0) lines.push(`- **Builds on:** ${page.refs.join(', ')}`)
  if (detail.referencedBy.length > 0) lines.push(`- **Referenced by:** ${detail.referencedBy.join(', ')}`)
  if (hasTeam(env)) lines.push(`- **URL:** ${origin}/?post=${page.slug} (standalone: ${origin}/${page.slug}/)`)
  if (page.visibility === 'public') lines.push(`- **Public URL:** ${origin}/p/${page.slug}/`)
  if (detail.files.length > 0) {
    lines.push(
      `- **Files (${detail.files.length}):** ${detail.files
        .map((file) => file.path)
        .slice(0, 20)
        .join(', ')}`,
    )
  }
  if (page.postNote !== '' && page.kind === 'page') lines.push('', `> ${page.postNote}`)
  if (detail.content !== '') {
    lines.push('', `## Content (${detail.contentKind})`, '', detail.content)
  }
  lines.push('', '## Comments', '', markdownOf(env, origin, detail.threads))
  return lines.join('\n')
}
