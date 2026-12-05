/**
 * Optional per-page partner password gate on `/<slug>/`:
 * lets the team lock a single page with a partner passphrase (`bun run password <slug> <pass>` or Share panel)
 * so external partners can open and comment on just that page without a team account.
 */
import { DateTime, Effect, Option, Schema } from 'effect'
import { hashPassword, makeSalt, readCookie, secretEqual, signHmacPayload, verifyHmacPayload } from './Crypto.ts'
import { type Env, sessionDaysOf, sessionSecretOf } from './Env.ts'
import { escapeHtml } from './Html.ts'
import { attempt, guardHeaders, mustDecode, refuse } from './Http.ts'

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"

const PagePasswordRow = Schema.Struct({
  page: Schema.String,
  salt: Schema.String,
  hash: Schema.String,
  version: Schema.Int,
  expires_at: Schema.NullOr(Schema.String),
})
const decodePasswordRows = mustDecode(Schema.decodeUnknownOption(Schema.Array(PagePasswordRow)), 'page_passwords row')

const PartnerCookieClaims = Schema.Struct({
  slug: Schema.String,
  ver: Schema.Int,
  name: Schema.String,
  exp: Schema.Number,
})
const decodePartnerCookie = Schema.decodeUnknownOption(PartnerCookieClaims)

const partnerCookieName = (slug: string): string => `crit_page_${slug.replaceAll(/[^a-z0-9_-]/giu, '_')}`

export const activePagePassword = Effect.fn('crit.partner.get')(function* (db: D1Database, slug: string) {
  const result = yield* attempt(() =>
    db
      .prepare(
        `SELECT page, salt, hash, version, expires_at FROM page_passwords
         WHERE page = ?1 AND (expires_at IS NULL OR expires_at > ${NOW}) LIMIT 1`,
      )
      .bind(slug)
      .all(),
  )
  const rows = yield* decodePasswordRows(result.results)
  return Option.fromNullishOr(rows[0])
})

export const upsertPagePassword = Effect.fn('crit.partner.set')(function* (
  db: D1Database,
  slug: string,
  password: string,
  expiresAt: string | null,
  now: string,
) {
  const salt = makeSalt()
  const hash = yield* attempt(() => hashPassword(salt, password))
  const result = yield* attempt(() =>
    db
      .prepare(
        `INSERT INTO page_passwords (page, salt, hash, version, expires_at, updated_at)
         VALUES (?1, ?2, ?3, 1, ?4, ?5)
         ON CONFLICT(page) DO UPDATE SET
           salt = excluded.salt,
           hash = excluded.hash,
           version = page_passwords.version + 1,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at
         RETURNING page, salt, hash, version, expires_at`,
      )
      .bind(slug, salt, hash, expiresAt, now)
      .all(),
  )
  const row = (yield* decodePasswordRows(result.results))[0]
  return { version: row?.version ?? 1, expiresAt: row?.expires_at ?? expiresAt }
})

export const clearPagePassword = Effect.fn('crit.partner.clear')(function* (db: D1Database, slug: string) {
  const result = yield* attempt(() => db.prepare('DELETE FROM page_passwords WHERE page = ?1').bind(slug).run())
  return result.meta.changes > 0
})

export const pruneAuthTables = Effect.fn('crit.partner.prune')(function* (db: D1Database, beforeIso: string) {
  const nowMs = DateTime.toEpochMillis(yield* DateTime.now)
  yield* attempt(() =>
    db.batch([
      db.prepare('DELETE FROM crit_auth_codes WHERE expires_at <= ?1 OR used_at IS NOT NULL').bind(beforeIso),
      db.prepare('DELETE FROM crit_auth_attempts WHERE window_start <= ?1').bind(beforeIso),
      db.prepare('DELETE FROM page_passwords WHERE expires_at IS NOT NULL AND expires_at <= ?1').bind(beforeIso),
      db.prepare('DELETE FROM oauth_assertions WHERE expires_at <= ?1').bind(nowMs),
    ]),
  )
})

export const verifyPartnerCookie = Effect.fn('crit.partner.verifyCookie')(function* (
  request: Request,
  env: Env,
  slug: string,
  version: number,
) {
  const secret = sessionSecretOf(env)
  const raw = readCookie(request, partnerCookieName(slug))
  if (secret === '' || raw === undefined) return Option.none<string>()
  const payload = yield* attempt(() => verifyHmacPayload(secret, raw))
  const claims = decodePartnerCookie(payload)
  if (Option.isNone(claims)) return Option.none<string>()
  const nowSec = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000)
  if (claims.value.slug !== slug || claims.value.ver !== version || claims.value.exp <= nowSec) {
    return Option.none<string>()
  }
  return Option.some(claims.value.name)
})

export const partnerGatePage = (
  siteTitle: string,
  slug: string,
  pageTitle: string,
  error?: string,
  status = 200,
): Response => {
  const errHtml = error === undefined ? '' : `<p class="auth-msg">${escapeHtml(error)}</p>`
  const body = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(pageTitle)} — ${escapeHtml(siteTitle)}</title>
    <link rel="stylesheet" href="/lib/base.css" />
    <style>
      .auth-card { max-width: 440px; margin: 48px auto; padding: 24px; border: 1px solid var(--line); border-radius: 14px; background: var(--card); }
      .auth-card h1 { margin-top: 0; font-size: 1.45rem; }
      .auth-form { display: grid; gap: 12px; margin-top: 14px; }
      .auth-form label { display: grid; gap: 5px; font-weight: 600; font-size: 0.9rem; }
      .auth-form input { padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: var(--ink); font: inherit; }
      .auth-form button { padding: 10px 14px; border: 0; border-radius: 8px; background: var(--accent); color: #ffffff; font: 600 0.95rem/1.2 inherit; cursor: pointer; }
      .auth-msg { padding: 10px 12px; border-radius: 8px; font-size: 0.9rem; margin: 12px 0; border: 1px solid var(--line); }
    </style>
  </head>
  <body>
    <main>
      <div class="auth-card">
        <h1>${escapeHtml(pageTitle)}</h1>
        <p class="muted">Enter the page password to view and comment, or <a href="/?next=${encodeURIComponent(`/${slug}/`)}">sign in as team</a>.</p>
        ${errHtml}
        <form class="auth-form" method="post" action="/_crit/auth/page/${encodeURIComponent(slug)}">
          <label>Your name (optional, for comments)
            <input name="name" autocomplete="name" maxlength="60" placeholder="Partner" />
          </label>
          <label>Page password
            <input type="password" name="password" required autofocus />
          </label>
          <button type="submit">Open page</button>
        </form>
      </div>
    </main>
  </body>
</html>
`
  return new Response(body, {
    status,
    headers: {
      ...guardHeaders,
      'referrer-policy': 'same-origin',
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

export const handlePartnerPasswordPost = Effect.fn('crit.partner.post')(function* (
  request: Request,
  env: Env,
  url: URL,
  slug: string,
) {
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  const okOrigin = origin === url.origin || (origin === 'null' && site === 'same-origin')
  if ((origin !== null && !okOrigin) || (site !== null && site !== 'same-origin')) {
    return yield* refuse(403, 'cross_site')
  }
  const row = yield* activePagePassword(env.DB, slug)
  if (Option.isNone(row)) return yield* refuse(404, 'not_found')
  const form = yield* attempt(() => request.formData()).pipe(Effect.option)
  const get = (key: string): string => {
    const val = Option.getOrUndefined(form)?.get(key)
    return typeof val === 'string' ? val.trim() : ''
  }
  const password = get('password')
  const name = get('name').slice(0, 60) || 'Partner'
  const digest = yield* attempt(() => hashPassword(row.value.salt, password))
  const ok = yield* attempt(() => secretEqual(digest, row.value.hash))
  if (!ok) return partnerGatePage(env.TITLE, slug, slug, 'Wrong password. Please try again.', 401)
  const secret = sessionSecretOf(env)
  if (secret === '') return yield* refuse(500, 'auth_not_configured')
  const ttl = sessionDaysOf(env) * 86_400
  const nowSec = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000)
  const token = yield* attempt(() => signHmacPayload(secret, { slug, ver: row.value.version, name, exp: nowSec + ttl }))
  const secure = url.protocol === 'https:'
  const cookie = [
    `${partnerCookieName(slug)}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${ttl}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ')
  return new Response(null, {
    status: 303,
    headers: { ...guardHeaders, location: `/${slug}/`, 'set-cookie': cookie, 'cache-control': 'no-store' },
  })
})
