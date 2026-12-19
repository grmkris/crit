/**
 * The agents' API, behind either `PUBLISH_TOKEN` or a per-agent D1 token (`AgentAuth.ts`).
 *
 * | Route                                 | Result                                                               |
 * | ------------------------------------- | -------------------------------------------------------------------- |
 * | `POST /api/publish/plan`              | `{ page, manifest }` → `{ missing }`, the hashes to upload           |
 * | `PUT /api/blobs/<sha256>`             | the file's bytes → 201                                               |
 * | `POST /api/publish/commit`            | `{ page, manifest, ... }` + `Idempotency-Key` → `{ page, replayed }` |
 * | `GET /api/feed`                       | enriched chronological feed (JSON or `Accept: text/markdown`)        |
 * | `POST /api/posts`                     | quick Markdown coordination post → 201 `{ page, replayed }`          |
 * | `GET /api/pages`                      | `{ pages }`, every live page                                         |
 * | `GET /api/pages/<slug>`               | full page/post detail + content + comments (JSON or Markdown)        |
 * | `GET /api/pages/<slug>/files/<path>`  | read one file from a live page's head manifest                       |
 * | `GET/PUT/DELETE /api/pages/<slug>/state[/<key>]` | shared D1 JSON page state (JSON or Markdown)              |
 * | `POST /api/pages/<slug>/comments`     | start a new comment/idea thread as an agent (CommentApi.ts)          |
 * | `PATCH /api/pages/<slug>`             | `{ keep }` → `{ page }`: a kept page never expires                   |
 * | `DELETE /api/pages/<slug>`            | takes the page down → 204                                            |
 * | `POST /api/pages/<slug>/visibility`   | `{ visibility }` → `{ page }`: `public` or `team`                    |
 * | `GET /api/pages/<slug>/links`         | `{ links }`: active share link ids and expiries                      |
 * | `POST /api/pages/<slug>/links`        | `{ days? }` → `{ id, url, expiresAt }`, a new link, shown once       |
 * | `DELETE /api/pages/<slug>/links[/id]` | revokes links → `{ revoked }`                                        |
 * | `GET/POST/DELETE /api/tokens[/id]`    | mint, list, revoke per-agent tokens + `/mcp/<agent>` URLs (`admin`)  |
 * | `POST /api/sweep`                     | runs the clean-up now → `{ expired, blobs }`                         |
 */
import { Effect, Option, Schema } from 'effect'
import {
  type AgentPrincipal,
  authorizeAgent,
  listAgentTokens,
  mintAgentToken,
  requireScope,
  revokeAgentToken,
} from './AgentAuth.ts'
import { commentApi } from './CommentApi.ts'
import { randomLinkId, randomToken, tokenHash } from './Crypto.ts'
import type { Env } from './Env.ts'
import { clearPagePassword, upsertPagePassword } from './PartnerAuth.ts'
import { handleAgentState } from './PageState.ts'
import {
  feedFilterFromUrl,
  formatFeedMarkdown,
  formatPageDetailMarkdown,
  publishBoardPost,
  readFeed,
  readPageDetail,
} from './Feed.ts'
import { attempt, bodyOf, guardHeaders, json, refuse } from './Http.ts'
import {
  BoardPostRequest,
  CreateAgentTokenRequest,
  KeepRequest,
  LinkRequest,
  PasswordRequest,
  type Visibility,
  VisibilityRequest,
} from './Model.ts'
import { commit, plan, putBlob } from './Publish.ts'
import { servePage } from './Serve.ts'
import {
  addLink,
  linksOf,
  listedPages,
  pageOf,
  removePage,
  revokeLink,
  revokeLinks,
  setKeep,
  setVisibility,
  viewOf,
} from './Store.ts'
import { sweep } from './Sweep.ts'
import { afterDays, amountOf, nowIso } from './Time.ts'

const decodeKeep = Schema.decodeUnknownOption(KeepRequest)
const decodeLink = Schema.decodeUnknownOption(LinkRequest)
const decodePassword = Schema.decodeUnknownOption(PasswordRequest)
const decodeVisibility = Schema.decodeUnknownOption(VisibilityRequest)
const decodePost = Schema.decodeUnknownOption(BoardPostRequest)
const decodeCreateToken = Schema.decodeUnknownOption(CreateAgentTokenRequest)

/** A new share link for a live page. `days` undefined takes the site's `linkDays`; 0 is until revoked. */
export const makeLink = Effect.fn('crit.api.link')(function* (
  env: Env,
  origin: string,
  slug: string,
  days: number | undefined,
) {
  if (env.OUTSIDERS === 'none') return yield* refuse(403, 'sharing_is_off')
  if (Option.isNone(yield* pageOf(env.DB, slug))) return yield* refuse(404, 'page_not_found')
  const token = randomToken()
  const id = randomLinkId()
  const expiresAt = yield* afterDays(days ?? amountOf(env.LINK_DAYS))
  const hash = yield* attempt(() => tokenHash(token))
  yield* addLink(env.DB, { id, hash, slug, now: yield* nowIso, expiresAt })
  return { id, url: `${origin}/s/${token}/${slug}/`, expiresAt }
})

/** Every link of a page stops working, or the one link `id` names. */
export const revoke = Effect.fn('crit.api.revoke')(function* (env: Env, slug: string, id?: string) {
  const now = yield* nowIso
  return {
    revoked: id === undefined ? yield* revokeLinks(env.DB, slug, now) : yield* revokeLink(env.DB, slug, id, now),
  }
})

/**
 * Opens a page to anyone at `/p/<slug>/`, or closes it to the team. `by` is who decided: a member's name, or `agent`.
 * A site with public pages off refuses to open one.
 */
export const changeVisibility = Effect.fn('crit.api.visibility')(function* (
  env: Env,
  slug: string,
  visibility: Visibility,
  by: string,
) {
  if (visibility === 'public' && env.PUBLIC_PAGES !== 'on') return yield* refuse(422, 'public_pages_off')
  const changed = yield* setVisibility(env.DB, slug, visibility, by, yield* nowIso)
  const page = changed ? yield* pageOf(env.DB, slug) : Option.none()
  if (Option.isNone(page)) return yield* refuse(404, 'page_not_found')
  return viewOf(page.value)
})

const link = Effect.fn('crit.api.newLink')(function* (request: Request, env: Env, origin: string, slug: string) {
  const text = yield* attempt(() => request.clone().text())
  const input = text.trim() === '' ? { days: undefined } : yield* bodyOf(request, decodeLink, 'invalid_link')
  return json(yield* makeLink(env, origin, slug, input.days), 201)
})

export const keepPage = Effect.fn('crit.api.keep')(function* (request: Request, env: Env, slug: string) {
  const input = yield* bodyOf(request, decodeKeep, 'invalid_keep')
  const kept = yield* setKeep(env.DB, slug, input.keep, yield* afterDays(amountOf(env.EXPIRY_DAYS)))
  const page = kept ? yield* pageOf(env.DB, slug) : Option.none()
  if (Option.isNone(page)) return yield* refuse(404, 'page_not_found')
  return json({ page: viewOf(page.value) })
})

const remove = Effect.fn('crit.api.remove')(function* (env: Env, slug: string) {
  const removed = yield* removePage(env.DB, slug, yield* nowIso)
  if (!removed) return yield* refuse(404, 'page_not_found')
  return new Response(null, { status: 204, headers: guardHeaders })
})

const onLinks = Effect.fn('crit.api.links')(function* (
  request: Request,
  env: Env,
  origin: string,
  slug: string,
  id: string | undefined,
  principal: AgentPrincipal,
) {
  const { method } = request
  if (method === 'DELETE') {
    yield* requireScope(principal, 'share')
    return json(yield* revoke(env, slug, id))
  }
  if (id === undefined && method === 'POST') {
    yield* requireScope(principal, 'share')
    return yield* link(request, env, origin, slug)
  }
  if (id === undefined && method === 'GET') {
    yield* requireScope(principal, 'read')
    return json({ links: yield* linksOf(env.DB, slug) })
  }
  return yield* refuse(405, 'method_not_allowed')
})

/** Sets or rotates a per-page partner password (bumps version so previous partner cookies stop working). */
export const setPartnerPassword = Effect.fn('crit.api.setPassword')(function* (
  env: Env,
  slug: string,
  password: string,
  days: number | undefined,
) {
  if (Option.isNone(yield* pageOf(env.DB, slug))) return yield* refuse(404, 'page_not_found')
  const expiresAt = yield* afterDays(days ?? amountOf(env.LINK_DAYS))
  const saved = yield* upsertPagePassword(env.DB, slug, password, expiresAt, yield* nowIso)
  return { hasPassword: true, version: saved.version, expiresAt: saved.expiresAt }
})

/** Removes a per-page partner password (instantly invalidating every partner session for that page). */
export const clearPartnerPassword = Effect.fn('crit.api.clearPassword')(function* (env: Env, slug: string) {
  if (Option.isNone(yield* pageOf(env.DB, slug))) return yield* refuse(404, 'page_not_found')
  yield* clearPagePassword(env.DB, slug)
  return { hasPassword: false, version: 0, expiresAt: null }
})

const markdownResponse = (body: string): Response =>
  new Response(body, {
    headers: { ...guardHeaders, 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'no-store' },
  })

const wantsMarkdown = (request: Request): boolean => (request.headers.get('accept') ?? '').includes('text/markdown')

const onFeed = Effect.fn('crit.api.feed')(function* (request: Request, env: Env, url: URL, principal: AgentPrincipal) {
  yield* requireScope(principal, 'read')
  const feed = yield* readFeed(env, feedFilterFromUrl(url), url.searchParams.get('all') === '1')
  return wantsMarkdown(request) ? markdownResponse(formatFeedMarkdown(feed, url.origin)) : json(feed)
})

const onPageFile = Effect.fn('crit.api.pageFile')(function* (
  request: Request,
  env: Env,
  slug: string,
  filePath: string,
  principal: AgentPrincipal,
) {
  yield* requireScope(principal, 'read')
  const row = yield* pageOf(env.DB, slug)
  if (Option.isNone(row)) return yield* refuse(404, 'page_not_found')
  return yield* servePage(request, env, viewOf(row.value), { slug, path: filePath }, `/api/pages/${slug}/files/`)
})

const onTokens = Effect.fn('crit.api.tokens')(function* (
  request: Request,
  env: Env,
  url: URL,
  id: string | undefined,
  principal: AgentPrincipal,
) {
  yield* requireScope(principal, 'admin')
  if (request.method === 'GET' && id === undefined) {
    return json({ tokens: yield* listAgentTokens(env.DB, url.origin) })
  }
  if (request.method === 'POST' && id === undefined) {
    const input = yield* bodyOf(request, decodeCreateToken, 'invalid_token_request')
    const created = yield* mintAgentToken(env, url.origin, {
      agentSlug: input.agentSlug,
      agentName: input.agentName ?? input.agentSlug,
      ownerEmail: input.ownerEmail ?? '',
      ownerName: input.ownerName,
      scopes: input.scopes,
    })
    return json(created, 201)
  }
  if (request.method === 'DELETE' && id !== undefined) {
    const revoked = yield* revokeAgentToken(env.DB, id)
    if (!revoked) return yield* refuse(404, 'token_not_found')
    return json({ revoked: true })
  }
  return yield* refuse(405, 'method_not_allowed')
})

const onPage = Effect.fn('crit.api.page')(function* (
  request: Request,
  env: Env,
  url: URL,
  slug: string,
  rest: string,
  principal: AgentPrincipal,
) {
  const { method } = request
  if (rest === '' && method === 'GET') {
    yield* requireScope(principal, 'read')
    const detail = yield* readPageDetail(env, slug)
    return wantsMarkdown(request) ? markdownResponse(formatPageDetailMarkdown(detail, env, url.origin)) : json(detail)
  }
  if (rest === '/visibility' && method === 'POST') {
    yield* requireScope(principal, 'share')
    const input = yield* bodyOf(request, decodeVisibility, 'invalid_visibility')
    return json({ page: yield* changeVisibility(env, slug, input.visibility, principal.agentName || 'agent') })
  }
  if (rest === '/password' && method === 'POST') {
    yield* requireScope(principal, 'share')
    const input = yield* bodyOf(request, decodePassword, 'invalid_password')
    return json(yield* setPartnerPassword(env, slug, input.password, input.days), 200)
  }
  if (rest === '/password' && method === 'DELETE') {
    yield* requireScope(principal, 'share')
    return json(yield* clearPartnerPassword(env, slug), 200)
  }
  if (rest === '' && method === 'PATCH') {
    yield* requireScope(principal, 'publish')
    return yield* keepPage(request, env, slug)
  }
  if (rest === '' && method === 'DELETE') {
    yield* requireScope(principal, 'publish')
    return yield* remove(env, slug)
  }
  return yield* refuse(405, 'method_not_allowed')
})

const onRootApi = (request: Request, env: Env, url: URL, principal: AgentPrincipal) => {
  const { method } = request
  const path = url.pathname
  if (method === 'POST' && path === '/api/publish/plan') {
    return Effect.andThen(requireScope(principal, 'publish'), plan(request, env))
  }
  if (method === 'POST' && path === '/api/publish/commit') {
    return Effect.andThen(requireScope(principal, 'publish'), commit(request, env, principal))
  }
  if (method === 'POST' && path === '/api/sweep') {
    return Effect.andThen(
      requireScope(principal, 'admin'),
      Effect.map(sweep(env), (done) => json(done)),
    )
  }
  if (method === 'GET' && path === '/api/feed') return onFeed(request, env, url, principal)
  if (method === 'POST' && path === '/api/posts') {
    return Effect.gen(function* () {
      yield* requireScope(principal, 'post')
      const input = yield* bodyOf(request, decodePost, 'invalid_post')
      if (input.visibility === 'public') yield* requireScope(principal, 'share')
      return json(yield* publishBoardPost(env, input, principal), 201)
    })
  }
  if (method === 'GET' && path === '/api/pages') {
    return Effect.gen(function* () {
      yield* requireScope(principal, 'read')
      return json({ pages: (yield* listedPages(env.DB, true)).map(viewOf) })
    })
  }
  return undefined
}

export const api = Effect.fn('crit.api')(function* (request: Request, env: Env, url: URL) {
  const principal = yield* authorizeAgent(request, env)
  const comment = commentApi(request, env, url, principal)
  if (comment !== undefined) return yield* comment
  const root = onRootApi(request, env, url, principal)
  if (root !== undefined) return yield* root
  const path = url.pathname
  const blob = /^\/api\/blobs\/([^/]+)$/u.exec(path)?.[1]
  if (request.method === 'PUT' && blob !== undefined) {
    yield* requireScope(principal, 'publish')
    return yield* putBlob(request, env, blob)
  }
  const tokenMatch = /^\/api\/tokens(?:\/([0-9a-f-]{36}))?$/u.exec(path)
  if (tokenMatch !== null) return yield* onTokens(request, env, url, tokenMatch[1], principal)
  const fileMatch = /^\/api\/pages\/([a-z0-9_][a-z0-9_-]{0,79})\/files\/(.+)$/u.exec(path)
  if (fileMatch !== null && (request.method === 'GET' || request.method === 'HEAD')) {
    return yield* onPageFile(request, env, fileMatch[1] ?? '', fileMatch[2] ?? '', principal)
  }
  const stateMatch = /^\/api\/pages\/([a-z0-9_][a-z0-9_-]{0,79})\/state(?:\/([^/]+))?$/u.exec(path)
  if (stateMatch !== null) {
    return yield* handleAgentState(request, env, stateMatch[1] ?? '', stateMatch[2], principal)
  }
  const page =
    /^\/api\/pages\/([a-z0-9_][a-z0-9_-]{0,79})(\/visibility|\/password|\/links(?:\/([0-9a-f]{16}))?)?$/u.exec(path)
  const slug = page?.[1]
  if (slug === undefined) return yield* refuse(404, 'not_found')
  const rest = page?.[2] ?? ''
  if (rest.startsWith('/links')) return yield* onLinks(request, env, url.origin, slug, page?.[3], principal)
  return yield* onPage(request, env, url, slug, rest, principal)
})
