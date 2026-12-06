/**
 * Team JSON API (`/_crit/api/*`), behind the member's verified Access or built-in session.
 * Powers the `@effect/ui` Feed, Viewer Shell, and MCP Connect dialog while keeping every write same-origin checked.
 */
import { Effect, Schema } from 'effect'
import { listAgentTokens, mintAgentToken, revokeAgentToken } from './AgentAuth.ts'
import { changeVisibility, clearPartnerPassword, keepPage, makeLink, revoke, setPartnerPassword } from './Api.ts'
import { uploadCommentAttachment } from './CommentAttachments.ts'
import { nameOf } from './Comments.ts'
import { type Env, hasTeam } from './Env.ts'
import { feedFilterFromUrl, publishBoardPost, readFeed, readPageDetail } from './Feed.ts'
import { bodyOf, json, refuse } from './Http.ts'
import { BoardPostRequest, CreateAgentTokenRequest, LinkRequest, PasswordRequest, VisibilityRequest } from './Model.ts'
import { revokeOAuthGrant } from './OAuth.ts'
import { listOAuthGrants } from './OAuthStore.ts'
import { removePage } from './Store.ts'
import { fromHere } from './Team.ts'
import { nowIso } from './Time.ts'

const decodePost = Schema.decodeUnknownOption(BoardPostRequest)
const decodeVisibility = Schema.decodeUnknownOption(VisibilityRequest)
const decodePassword = Schema.decodeUnknownOption(PasswordRequest)
const decodeLink = Schema.decodeUnknownOption(LinkRequest)
const decodeCreateToken = Schema.decodeUnknownOption(CreateAgentTokenRequest)

const applyWriteAction = Effect.fn('crit.teamApi.pageWrite')(function* (
  request: Request,
  env: Env,
  url: URL,
  slug: string,
  action: string,
  member: string,
) {
  const routeKey = `${request.method} ${action}`
  switch (routeKey) {
    case 'DELETE ': {
      const removed = yield* removePage(env.DB, slug, yield* nowIso)
      if (!removed) return yield* refuse(404, 'page_not_found')
      return json({ removed: true })
    }
    case 'POST /visibility': {
      const input = yield* bodyOf(request, decodeVisibility, 'invalid_visibility')
      return json({ page: yield* changeVisibility(env, slug, input.visibility, member) })
    }
    case 'PATCH /keep':
      return yield* keepPage(request, env, slug)
    case 'POST /links': {
      const body = yield* bodyOf(request, decodeLink, 'invalid_link').pipe(
        Effect.orElseSucceed(() => ({ days: undefined })),
      )
      return json(yield* makeLink(env, url.origin, slug, body.days), 201)
    }
    case 'POST /links/revoke':
      return json(yield* revoke(env, slug))
    case 'POST /password': {
      const input = yield* bodyOf(request, decodePassword, 'invalid_password')
      return json(yield* setPartnerPassword(env, slug, input.password, input.days))
    }
    case 'POST /password/clear':
      return json(yield* clearPartnerPassword(env, slug))
    default:
      return yield* refuse(405, 'method_not_allowed')
  }
})

const handlePageAction = Effect.fn('crit.teamApi.pageAction')(function* (
  request: Request,
  env: Env,
  url: URL,
  slug: string,
  action: string,
  member: string,
) {
  if (action === '' && request.method === 'GET') return json(yield* readPageDetail(env, slug))
  yield* fromHere(request, url)
  return yield* applyWriteAction(request, env, url, slug, action, member)
})

const handleTokens = Effect.fn('crit.teamApi.tokens')(function* (
  request: Request,
  env: Env,
  url: URL,
  email: string,
  member: string,
  tokenId: string | undefined,
) {
  if (request.method === 'GET' && tokenId === undefined) {
    return json({ tokens: yield* listAgentTokens(env.DB, url.origin) })
  }
  yield* fromHere(request, url)
  if (request.method === 'POST' && tokenId === undefined) {
    const input = yield* bodyOf(request, decodeCreateToken, 'invalid_token_request')
    const created = yield* mintAgentToken(env, url.origin, {
      agentSlug: input.agentSlug,
      agentName: input.agentName ?? input.agentSlug,
      ownerEmail: input.ownerEmail ?? email,
      ownerName: input.ownerName ?? member,
      scopes: input.scopes,
    })
    return json(created, 201)
  }
  if (request.method === 'DELETE' && tokenId !== undefined) {
    const revoked = yield* revokeAgentToken(env.DB, tokenId)
    if (!revoked) return yield* refuse(404, 'token_not_found')
    return json({ revoked: true })
  }
  return yield* refuse(405, 'method_not_allowed')
})

const handleOAuthGrants = Effect.fn('crit.team.oauthGrants')(function* (
  request: Request,
  env: Env,
  url: URL,
  id: string | undefined,
) {
  if (request.method === 'GET' && id === undefined) return json({ grants: yield* listOAuthGrants(env.DB) })
  if (request.method === 'DELETE' && id !== undefined) {
    yield* fromHere(request, url)
    yield* revokeOAuthGrant(env, url.origin, decodeURIComponent(id))
    return json({ revoked: true })
  }
  return yield* refuse(405, 'method_not_allowed')
})

const handleStaticTeamRoute = Effect.fn('crit.teamApi.static')(function* (
  request: Request,
  env: Env,
  url: URL,
  rest: string,
  email: string,
  member: string,
) {
  if (rest === '/me' && request.method === 'GET') {
    return json({
      email,
      name: member,
      title: env.TITLE,
      lead: env.LEAD,
      origin: url.origin,
      publicPages: env.PUBLIC_PAGES === 'on',
      sharing: env.OUTSIDERS !== 'none',
      teamAuth: hasTeam(env),
    })
  }
  if (rest === '/feed' && request.method === 'GET') {
    return json(yield* readFeed(env, feedFilterFromUrl(url), false))
  }
  if (rest === '/posts' && request.method === 'POST') {
    yield* fromHere(request, url)
    const input = yield* bodyOf(request, decodePost, 'invalid_post')
    return json(yield* publishBoardPost(env, input, undefined, member), 201)
  }
  if (rest === '/comment-attachments' && request.method === 'POST') {
    yield* fromHere(request, url)
    return yield* uploadCommentAttachment(request, env)
  }
  return undefined
})

/** Handles `/_crit/api/*` for a signed-in member, or returns `undefined` when the path is not a team API route. */
export const teamApi = (request: Request, env: Env, url: URL, email: string) => {
  if (!url.pathname.startsWith('/_crit/api/')) return undefined
  const member = nameOf(env, email)
  const rest = url.pathname.slice('/_crit/api'.length)
  return Effect.gen(function* () {
    const staticRes = yield* handleStaticTeamRoute(request, env, url, rest, email, member)
    if (staticRes !== undefined) return staticRes
    const grantMatch = /^\/oauth\/grants(?:\/([^/]+))?$/u.exec(rest)
    if (grantMatch !== null) return yield* handleOAuthGrants(request, env, url, grantMatch[1])
    const tokenMatch = /^\/tokens(?:\/([0-9a-f-]{36}))?$/u.exec(rest)
    if (tokenMatch !== null) return yield* handleTokens(request, env, url, email, member, tokenMatch[1])
    const pageMatch =
      /^\/pages\/([a-z0-9_][a-z0-9_-]{0,79})(\/visibility|\/keep|\/links|\/links\/revoke|\/password|\/password\/clear)?$/u.exec(
        rest,
      )
    if (pageMatch !== null) {
      return yield* handlePageAction(request, env, url, pageMatch[1] ?? '', pageMatch[2] ?? '', member)
    }
    return yield* refuse(404, 'not_found')
  })
}
