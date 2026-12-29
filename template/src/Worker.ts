/**
 * Cloudflare Worker entrypoint:
 * - `/api/auth/*`: `@yielded/auth` stateful D1 sessions and 6-digit Email OTP
 * - `/.well-known/oauth-*`, `/oauth/mcp/*`: `@yielded/auth` OAuth 2.1 Authorization Server for MCP
 * - `/api/*`: agents' publish, feed, post, comment, share, and token API
 * - `/mcp` & `/mcp/<agent>`: stateless Streamable HTTP MCP server (OAuth 2.1 + per-agent Bearer)
 * - `/lib/*`: public review assets (`/lib/base.css`, `/lib/pele.js`, `/lib/diagrams.js`, `/lib/comments.js`)
 * - `/p/<slug>/*` & `/s/<token>/<slug>/*`: public pages & share links
 * - `/`, `/<slug>/`, `/login/mcp`, `/_crit/assets/*`: `@effect/ui` SPA shell & Viewer Shell (renders LoginView when signed out)
 * - `/_crit/api/*`, `/_crit/raw/<slug>/*` & `/<slug>/*`: private team board API, raw iframe pages, and assets guarded by `@yielded/auth` (or partner password on `/<slug>/`)
 */
import { Effect, Option, Schema } from 'effect'
import { api } from './Api.ts'
import { handleAuth, verifyHumanSession } from './Auth.ts'
import { serveCommentAttachment } from './CommentAttachments.ts'
import { comments, commentsRest, guestOf, memberOf, nameOf } from './Comments.ts'
import { tokenHash } from './Crypto.ts'
import { type Env, hasTeam } from './Env.ts'
import { type Address, addressOf, publicAddressOf, rawAddressOf, sharedAddressOf } from './Files.ts'
import { escapeHtml } from './Html.ts'
import { attempt, guardHeaders, notFound, problem, redirect, refuse, text } from './Http.ts'
import { libFile } from './Lib.ts'
import { mcp, mcpAgentOf } from './Mcp.ts'
import { type PageView, reservedSlugs, Slug } from './Model.ts'
import { handleOAuth, isOAuthPath } from './OAuth.ts'
import { activePagePassword, handlePartnerPasswordPost, partnerGatePage, verifyPartnerCookie } from './PartnerAuth.ts'
import { handleTeamState, stateRest } from './PageState.ts'
import { servePage } from './Serve.ts'
import { indexPage, notHere, notice } from './Shell.ts'
import { listedPages, pageOf, sharedPage, viewOf } from './Store.ts'
import { sweep } from './Sweep.ts'
import { teamControl } from './Team.ts'
import { teamApi } from './TeamApi.ts'

const reading = (request: Request) => request.method === 'GET' || request.method === 'HEAD'

/** Private answers are for this origin's own pages only: no other site may embed or read them. */
const privately = (response: Response): Response => {
  const headers = new Headers(response.headers)
  headers.set('cross-origin-resource-policy', 'same-origin')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

/** A visitor's page (public, share link, or partner password): its files, and comments under `…/_crit/comments`. */
const visitorPage = Effect.fn('crit.visitor')(function* (
  request: Request,
  env: Env,
  url: URL,
  page: PageView,
  address: Address,
  base: string,
  linkHash: string,
) {
  const rest = commentsRest(address.path)
  if (rest !== undefined) {
    return yield* comments(request, env, yield* guestOf(request, env, page.slug, linkHash), url, rest)
  }
  if (!reading(request)) return text('Method not allowed.', 405)
  return yield* servePage(request, env, page, address, base)
})

const shared = Effect.fn('crit.shared')(function* (request: Request, env: Env, url: URL) {
  const where = sharedAddressOf(url.pathname)
  if (where === undefined || env.OUTSIDERS === 'none') return notHere()
  const hash = yield* attempt(() => tokenHash(where.token))
  const page = yield* sharedPage(env.DB, hash, where.address.slug)
  if (Option.isNone(page)) return notHere()
  const base = `/s/${where.token}/${where.address.slug}/`
  return yield* visitorPage(request, env, url, viewOf(page.value), where.address, base, hash)
})

const published = Effect.fn('crit.public')(function* (request: Request, env: Env, url: URL) {
  const address = publicAddressOf(url.pathname)
  if (address === undefined || env.PUBLIC_PAGES !== 'on') return notHere()
  const page = yield* pageOf(env.DB, address.slug)
  if (Option.isNone(page) || page.value.visibility !== 'public') return notHere()
  const view = viewOf(page.value)
  return yield* visitorPage(request, env, url, view, address, `/p/${view.slug}/`, `public:${view.slug}`)
})

const SPA_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"

const renderSpaIndexHtml = (rawHtml: string, title: string, method: string, baseHeaders?: HeadersInit): Response => {
  const headers = new Headers(baseHeaders)
  for (const [k, v] of Object.entries(guardHeaders)) headers.set(k, v)
  headers.set('content-security-policy', SPA_CSP)
  headers.set('content-type', 'text/html; charset=utf-8')
  headers.set('referrer-policy', 'same-origin')
  headers.set('cache-control', 'no-store')
  if (method === 'HEAD') return new Response(null, { status: 200, headers })
  const html = rawHtml.replace('<title>crit</title>', `<title>${escapeHtml(title)}</title>`)
  return new Response(html, { status: 200, headers })
}

/** Serves the `@effect/ui` SPA shell (with page/site title injected), requiring a session before any SSR index fallback. */
const serveSpaShell = Effect.fn('crit.spa.shell')(function* (
  request: Request,
  env: Env,
  url: URL,
  titleOverride?: string,
) {
  if (!reading(request)) return text('Method not allowed.', 405)
  const title = titleOverride ?? env.TITLE
  if (env.ASSETS !== undefined) {
    const indexReq = new Request(new URL('/index.html', url.origin), { method: request.method })
    const res = yield* attempt(() => env.ASSETS?.fetch(indexReq) ?? Promise.resolve(notFound()))
    if (res.status === 200) {
      const raw = request.method === 'HEAD' ? '' : yield* attempt(() => res.text())
      return renderSpaIndexHtml(raw, title, request.method, res.headers)
    }
  }
  if (env.SPA_INDEX_HTML !== undefined) {
    return renderSpaIndexHtml(env.SPA_INDEX_HTML, title, request.method)
  }
  const session = yield* verifyHumanSession(request, env)
  if (session === undefined) return notice(401, 'Sign-in required', 'Sign in to open the team board.')
  const pages = (yield* listedPages(env.DB, false)).map(viewOf)
  return indexPage(env.TITLE, env.LEAD, pages, {
    publicPages: env.PUBLIC_PAGES === 'on',
    sharing: env.OUTSIDERS !== 'none',
    builtinAuth: hasTeam(env),
    activeTag: url.searchParams.get('tag')?.trim().toLowerCase() || undefined,
  })
})

const serveSpaAsset = Effect.fn('crit.spa.asset')(function* (request: Request, env: Env) {
  if (env.ASSETS === undefined || !reading(request)) return notFound()
  const res = yield* attempt(() => env.ASSETS?.fetch(request) ?? Promise.resolve(notFound()))
  if (res.status !== 200) return res
  const headers = new Headers(res.headers)
  for (const [k, v] of Object.entries(guardHeaders)) headers.set(k, v)
  return new Response(res.body, { status: res.status, headers })
})

/** Handles team-only page subroutes (`_crit/comments`, `_crit/state`) for both direct and raw iframe routes. */
const teamPageSubroute = Effect.fn('crit.team.subroute')(function* (
  request: Request,
  env: Env,
  url: URL,
  email: string,
  address: Address,
) {
  const rest = commentsRest(address.path)
  if (rest !== undefined) {
    return Option.some(yield* comments(request, env, yield* memberOf(env, email, address.slug), url, rest))
  }
  const statePath = stateRest(address.path)
  if (statePath !== undefined) {
    return Option.some(yield* handleTeamState(request, env, url, address.slug, nameOf(env, email), statePath))
  }
  return Option.none<Response>()
})

/** Serves raw page files (and comments/state APIs) for `/_crit/raw/<slug>/*` inside the Viewer Shell iframe. */
const teamRawPage = Effect.fn('crit.team.raw')(function* (
  request: Request,
  env: Env,
  url: URL,
  email: string,
  address: Address,
) {
  const page = yield* pageOf(env.DB, address.slug)
  if (Option.isNone(page)) return notHere()
  const sub = yield* teamPageSubroute(request, env, url, email, address)
  if (Option.isSome(sub)) return sub.value
  if (!reading(request)) return text('Method not allowed.', 405)
  return yield* servePage(request, env, viewOf(page.value), address, `/_crit/raw/${address.slug}/`)
})

/** Signed-in team routes: `/_crit/api/*`, `/_crit/raw/<slug>/*`, legacy team controls, and `/<slug>/*` Viewer Shell + assets. */
const team = Effect.fn('crit.team')(function* (request: Request, env: Env, url: URL, email: string) {
  const apiRoute = teamApi(request, env, url, email)
  if (apiRoute !== undefined) return yield* apiRoute
  const control = teamControl(request, env, url, nameOf(env, email))
  if (control !== undefined) return yield* control
  const raw = rawAddressOf(url.pathname)
  if (raw !== undefined) return yield* teamRawPage(request, env, url, email, raw)
  const address = addressOf(url.pathname)
  if (address === undefined) return notHere()
  const page = yield* pageOf(env.DB, address.slug)
  if (Option.isNone(page)) return notHere()
  const sub = yield* teamPageSubroute(request, env, url, email, address)
  if (Option.isSome(sub)) return sub.value
  if (!reading(request)) return text('Method not allowed.', 405)
  if (address.path === undefined) return redirect(`/${address.slug}/${url.search}`)
  const isPageRoot = address.path === '' || address.path === 'index.html'
  if (isPageRoot && request.headers.get('sec-fetch-dest') !== 'iframe') {
    return yield* serveSpaShell(request, env, url, `${page.value.title} · ${env.TITLE}`)
  }
  return yield* servePage(request, env, viewOf(page.value), address, `/${address.slug}/`)
})

/** Per-page partner password access at `/<slug>/*` when a visitor is not signed in as team. */
const partnerAccess = Effect.fn('crit.partner')(function* (request: Request, env: Env, url: URL) {
  const address = addressOf(url.pathname)
  if (address === undefined) return Option.none<Response>()
  const pw = yield* activePagePassword(env.DB, address.slug)
  if (Option.isNone(pw)) return Option.none<Response>()
  const page = yield* pageOf(env.DB, address.slug)
  if (Option.isNone(page)) return Option.none<Response>()
  const partner = yield* verifyPartnerCookie(request, env, address.slug, pw.value.version)
  if (Option.isSome(partner)) {
    return Option.some(
      yield* visitorPage(
        request,
        env,
        url,
        viewOf(page.value),
        address,
        `/${address.slug}/`,
        `pass:${address.slug}:${pw.value.version}`,
      ),
    )
  }
  const rest = commentsRest(address.path)
  if (rest !== undefined || !reading(request)) {
    return Option.some(notice(401, 'Password required', 'Enter the partner password to open this page.'))
  }
  return Option.some(partnerGatePage(env.TITLE, address.slug, page.value.title))
})

const redirectToSignIn = (url: URL): Response =>
  new Response(null, {
    status: 302,
    headers: {
      ...guardHeaders,
      location: `/?next=${encodeURIComponent(`${url.pathname}${url.search}`)}`,
      'cache-control': 'no-store',
    },
  })

const legacyPostRedirect = (request: Request, url: URL): Response | undefined => {
  if (!reading(request) || url.pathname !== '/') return undefined
  const post = url.searchParams.get('post')?.trim() ?? ''
  if (post === '' || !Schema.is(Slug)(post) || reservedSlugs.includes(post)) return undefined
  const params = new URLSearchParams(url.search)
  params.delete('post')
  const qs = params.toString()
  return new Response(null, {
    status: 302,
    headers: {
      ...guardHeaders,
      location: `/${post}/${qs === '' ? '' : `?${qs}`}`,
      'cache-control': 'no-store',
    },
  })
}

const guarded = Effect.fn('crit.guarded')(function* (request: Request, env: Env, url: URL) {
  if (!hasTeam(env)) return notHere()
  const path = url.pathname
  if (path.startsWith('/_crit/assets/')) return yield* serveSpaAsset(request, env)
  const legacy = legacyPostRedirect(request, url)
  if (legacy !== undefined) return privately(legacy)
  if (path === '/' || path === '/login/mcp') return privately(yield* serveSpaShell(request, env, url))
  const session = yield* verifyHumanSession(request, env)
  if (session !== undefined) return privately(yield* team(request, env, url, session.email))
  if (path.startsWith('/_crit/api/')) return yield* refuse(401, 'unauthorized')
  const partner = yield* partnerAccess(request, env, url)
  if (Option.isSome(partner)) return privately(partner.value)
  const acceptsHtml = (request.headers.get('accept') ?? '').includes('text/html')
  if (reading(request) && acceptsHtml) return privately(redirectToSignIn(url))
  return privately(notice(403, 'Sign-in required', 'This page opens only through the team sign-in.'))
})

const route = Effect.fn('crit.route')(function* (request: Request, env: Env) {
  const url = new URL(request.url)
  const path = url.pathname
  if (isOAuthPath(path)) return yield* handleOAuth(request, env)
  if (path.startsWith('/api/auth/')) return privately(yield* handleAuth(request, env))
  if (path.startsWith('/api/')) return yield* api(request, env, url)
  const mcpRoute = mcpAgentOf(path)
  if (mcpRoute !== undefined) return yield* mcp(request, env, url, mcpRoute.agentSlug)
  if (path.startsWith('/lib/')) return (reading(request) ? libFile(request, path) : undefined) ?? notHere()
  const attachment = serveCommentAttachment(request, env, path)
  if (attachment !== undefined) return yield* attachment
  if (path.startsWith('/s/')) return yield* shared(request, env, url)
  if (path.startsWith('/p/')) return yield* published(request, env, url)
  const partnerPost = /^\/_crit\/auth\/page\/([a-z0-9_][a-z0-9_-]{0,79})$/u.exec(path)
  if (partnerPost !== null && request.method === 'POST') {
    return privately(yield* handlePartnerPasswordPost(request, env, url, partnerPost[1] ?? ''))
  }
  if (path === '/p' || path === '/s') return notHere()
  return yield* guarded(request, env, url)
})

export default {
  fetch: (request: Request, env) =>
    Effect.runPromise(
      route(request, env).pipe(
        Effect.catchTag('Refused', (failure) => Effect.succeed(problem(failure))),
        Effect.catchTag('Unavailable', (failure) =>
          Effect.logError('crit unavailable', failure.cause).pipe(Effect.as(text('Something went wrong.', 500))),
        ),
      ),
    ),
  /** The cron (stack.ts): expired pages, old versions and unused files go. */
  scheduled: (_controller, env, ctx) => {
    ctx.waitUntil(
      Effect.runPromise(
        sweep(env).pipe(
          Effect.flatMap((done) => Effect.logInfo('crit sweep', done)),
          Effect.catchTag('Unavailable', (failure) => Effect.logError('crit sweep failed', failure.cause)),
        ),
      ),
    )
  },
} satisfies ExportedHandler<Env>
