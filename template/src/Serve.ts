/** Serves one file of a page's head version from R2, with conditionals and byte ranges (iPhone video needs a 206). */
import { Effect, Option } from 'effect'
import { readBlobBody } from './Blobs.ts'
import type { Env } from './Env.ts'
import { type Address, answerFor, etagOf, resolve } from './Files.ts'
import { guardHeaders, notFound, redirect } from './Http.ts'
import type { ManifestEntry, PageView } from './Model.ts'
import { manifestOf } from './Store.ts'

const COMMENTS_TAG = '<script src="/lib/comments.js" defer></script>'
const encoder = new TextEncoder()
const decoder = new TextDecoder()

const isHtmlEntry = (entry: ManifestEntry): boolean => entry.contentType.toLowerCase().startsWith('text/html')

const injectCommentsScript = (html: string): string => {
  if (/\/lib\/comments\.js\b/u.test(html)) return html
  if (/<\/body>/iu.test(html)) return html.replace(/<\/body>/iu, `${COMMENTS_TAG}\n</body>`)
  if (/<\/html>/iu.test(html)) return html.replace(/<\/html>/iu, `${COMMENTS_TAG}\n</html>`)
  return `${html}\n${COMMENTS_TAG}`
}

const streamToText = async (body: ReadableStream | Uint8Array): Promise<string> => {
  if (body instanceof Uint8Array) return decoder.decode(body)
  return await new Response(body).text()
}

const fileHeaders = (entry: ManifestEntry, allowSelfFrame: boolean): Record<string, string> => ({
  ...guardHeaders,
  ...(allowSelfFrame ? { 'x-frame-options': 'SAMEORIGIN', 'content-security-policy': "frame-ancestors 'self'" } : {}),
  'content-type': entry.contentType,
  etag: isHtmlEntry(entry) ? `"${entry.sha256}-cm"` : etagOf(entry),
  'accept-ranges': 'bytes',
  // Revalidated on every use: a publish shows at once, and an unchanged file costs a 304.
  'cache-control': 'private, no-cache',
})

const serveInjectedHtml = Effect.fn('crit.serve.html')(function* (
  request: Request,
  env: Env,
  entry: ManifestEntry,
  headers: Record<string, string>,
) {
  const raw = yield* readBlobBody(env, entry.sha256)
  if (raw === undefined) return notFound()
  const html = injectCommentsScript(yield* Effect.promise(() => streamToText(raw)))
  const bytes = encoder.encode(html)
  headers['content-length'] = String(bytes.byteLength)
  return new Response(request.method === 'HEAD' ? null : bytes, { status: 200, headers })
})

const fileOf = Effect.fn('crit.serve.file')(function* (
  request: Request,
  env: Env,
  entry: ManifestEntry,
  allowSelfFrame: boolean,
) {
  const headers = fileHeaders(entry, allowSelfFrame)
  const inject = isHtmlEntry(entry) && request.headers.get('range') === null
  const checkEntry = inject ? { ...entry, sha256: `${entry.sha256}-cm` } : entry
  const answer = answerFor(request.headers, checkEntry)
  if (answer.kind === 'not_modified') return new Response(null, { status: 304, headers })
  if (answer.kind === 'precondition_failed') return new Response(null, { status: 412, headers })
  if (answer.kind === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${entry.size}` } })
  }
  if (inject) return yield* serveInjectedHtml(request, env, entry, headers)
  const part = answer.kind === 'part' ? answer.range : undefined
  if (part !== undefined) {
    headers['content-range'] = `bytes ${part.offset}-${part.offset + part.length - 1}/${entry.size}`
  }
  headers['content-length'] = String(part === undefined ? entry.size : part.length)
  const status = part === undefined ? 200 : 206
  if (request.method === 'HEAD') return new Response(null, { status, headers })
  const body = yield* readBlobBody(env, entry.sha256, part)
  if (body === undefined) return notFound()
  return new Response(body, { status, headers })
})

/**
 * A page's file for a GET or HEAD. `base` is the page's address as the reader opened it (`/<slug>/`, `/p/<slug>/`
 * or `/s/<token>/<slug>/`), which redirects are written against.
 */
export const servePage = Effect.fn('crit.serve.page')(function* (
  request: Request,
  env: Env,
  page: PageView,
  address: Address,
  base: string,
) {
  const { search } = new URL(request.url)
  if (address.path === undefined) return redirect(base + search)
  const manifest = yield* manifestOf(env.DB, page.slug, page.version)
  if (Option.isNone(manifest)) return notFound()
  const found = resolve(manifest.value, address.path)
  if (found.kind === 'slash') return redirect(base + found.path + search)
  if (found.kind === 'missing') return notFound()
  return yield* fileOf(request, env, found.entry, base.startsWith('/_crit/raw/'))
})
