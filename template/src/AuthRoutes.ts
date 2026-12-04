/**
 * Built-in auth routes & HTML forms (`/_crit/login`, `/_crit/logout`, `/_crit/auth/*`) plus the per-page partner gate.
 * Styled with `/lib/base.css` and pure HTML forms so login works with zero client JS.
 */
import { DateTime, Effect, Option } from 'effect'
import {
  activePagePassword,
  clearAuthFailures,
  consumeOtpCode,
  isRateLimited,
  recordAuthFailure,
  storeOtpCode,
} from './AuthStore.ts'
import {
  cookieHeader,
  hashOtp,
  hashPassword,
  partnerCookieName,
  randomOtpCode,
  safeNext,
  secretEqual,
  sessionSecondsOf,
  signCookieValue,
  teamCookieName,
  teamEmailsOf,
} from './BuiltinAuth.ts'
import { randomId } from './Crypto.ts'
import { type Env, hasBuiltinAuth, hasEmailOtp, hasTeamPassword } from './Env.ts'
import { escapeHtml } from './Html.ts'
import { attempt, guardHeaders, refuse } from './Http.ts'

const htmlResponse = (body: string, status: number, extraHeaders: Record<string, string> = {}): Response =>
  new Response(body, {
    status,
    headers: {
      ...guardHeaders,
      // Keep outbound referrers off cross-origin links without forcing browsers to send `Origin: null` on form POSTs.
      'referrer-policy': 'same-origin',
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  })

const redirect = (location: string, cookie?: string): Response => {
  const headers = new Headers({ ...guardHeaders, location, 'cache-control': 'no-store' })
  if (cookie !== undefined) headers.set('set-cookie', cookie)
  return new Response(null, { status: 303, headers })
}

const authShell = (title: string, body: string): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(title)}</title>
    <link rel="stylesheet" href="/lib/base.css" />
    <style>
      .auth-card { max-width: 440px; margin: 48px auto; padding: 24px; border: 1px solid var(--line); border-radius: 14px; background: var(--card); }
      .auth-card h1 { margin-top: 0; font-size: 1.45rem; }
      .auth-form { display: grid; gap: 12px; margin-top: 14px; }
      .auth-form label { display: grid; gap: 5px; font-weight: 600; font-size: 0.9rem; }
      .auth-form input { padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: var(--ink); font: inherit; }
      .auth-form button { padding: 10px 14px; border: 0; border-radius: 8px; background: var(--accent); color: #ffffff; font: 600 0.95rem/1.2 inherit; cursor: pointer; }
      .auth-sep { margin: 22px 0; border: 0; border-top: 1px solid var(--line); }
      .auth-msg { padding: 10px 12px; border-radius: 8px; font-size: 0.9rem; margin: 12px 0; border: 1px solid var(--line); }
    </style>
  </head>
  <body>
    <main>
      <div class="auth-card">
${body}
      </div>
    </main>
  </body>
</html>
`

const readForm = Effect.fn('crit.auth.form')(function* (request: Request) {
  const form = yield* attempt(() => request.formData()).pipe(Effect.option)
  return (name: string): string => {
    const value = Option.getOrUndefined(form)?.get(name)
    return typeof value === 'string' ? value.trim() : ''
  }
})

const clientIp = (request: Request): string =>
  request.headers.get('cf-connecting-ip')?.trim() ||
  request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
  'local'

const fromSameOrigin = (request: Request, url: URL) => {
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  const sameOriginHeader = origin === url.origin || (origin === 'null' && site === 'same-origin')
  const bad = (origin !== null && !sameOriginHeader) || (site !== null && site !== 'same-origin')
  return bad ? refuse(403, 'cross_site') : Effect.void
}

const loginPage = (
  env: Env,
  next: string,
  options: { readonly error?: string; readonly sentEmail?: string } = {},
  status = 200,
): Response => {
  const safe = safeNext(next)
  const otp = hasEmailOtp(env)
  const pw = hasTeamPassword(env)
  const noticeHtml =
    options.error !== undefined
      ? `<p class="auth-msg">${escapeHtml(options.error)}</p>`
      : options.sentEmail !== undefined
        ? `<p class="auth-msg">If <strong>${escapeHtml(options.sentEmail)}</strong> is on the team list, a 6-digit code was sent. Enter it below.</p>`
        : ''

  const otpSection = !otp
    ? ''
    : options.sentEmail !== undefined
      ? `<form class="auth-form" method="post" action="/_crit/auth/otp/verify">
          <input type="hidden" name="next" value="${escapeHtml(safe)}" />
          <input type="hidden" name="email" value="${escapeHtml(options.sentEmail)}" />
          <label>6-digit email code
            <input name="code" inputmode="numeric" pattern="[0-9\\s-]{6,12}" autocomplete="one-time-code" required autofocus placeholder="123456" />
          </label>
          <button type="submit">Verify code &amp; sign in</button>
        </form>
        <p class="muted" style="margin-top:10px"><a href="/_crit/login?next=${encodeURIComponent(safe)}">Use a different email</a></p>`
      : `<form class="auth-form" method="post" action="/_crit/auth/otp/request">
          <input type="hidden" name="next" value="${escapeHtml(safe)}" />
          <label>Team email
            <input type="email" name="email" autocomplete="email" required placeholder="you@company.com" />
          </label>
          <button type="submit">Email me a 6-digit code</button>
        </form>`

  const pwSection = !pw
    ? ''
    : `${otp ? '<hr class="auth-sep" />' : ''}<form class="auth-form" method="post" action="/_crit/auth/password">
        <input type="hidden" name="next" value="${escapeHtml(safe)}" />
        <label>Team email
          <input type="email" name="email" autocomplete="email" required placeholder="you@company.com" />
        </label>
        <label>Team password
          <input type="password" name="password" autocomplete="current-password" required />
        </label>
        <button type="submit">Sign in with password</button>
      </form>`

  return htmlResponse(
    authShell(
      `Sign in · ${env.TITLE}`,
      `<h1>${escapeHtml(env.TITLE)}</h1>
       <p class="muted">Team sign-in required for private pages.</p>
       ${noticeHtml}
       ${otpSection}
       ${pwSection}`,
    ),
    status,
  )
}

export const partnerGatePage = (
  siteTitle: string,
  pageTitle: string,
  slug: string,
  error?: string,
  status = 401,
): Response =>
  htmlResponse(
    authShell(
      `Partner access · ${pageTitle}`,
      `<h1>${escapeHtml(pageTitle)}</h1>
       <p class="muted">Enter the partner password to open this page on ${escapeHtml(siteTitle)}.</p>
       ${error === undefined ? '' : `<p class="auth-msg">${escapeHtml(error)}</p>`}
       <form class="auth-form" method="post" action="/_crit/auth/page/${escapeHtml(slug)}">
         <label>Your name (optional, for comments)
           <input type="text" name="name" maxlength="60" placeholder="Alan" />
         </label>
         <label>Page password
           <input type="password" name="password" required autofocus />
         </label>
         <button type="submit">Open page</button>
       </form>
       <p class="muted" style="margin-top:16px">Team member? <a href="/_crit/login?next=${encodeURIComponent(`/${slug}/`)}">Sign in here</a></p>`,
    ),
    status,
  )

const issueTeamCookie = Effect.fn('crit.auth.issueTeam')(function* (env: Env, url: URL, email: string, next: string) {
  const nowSec = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000)
  const ttl = sessionSecondsOf(env)
  const token = yield* attempt(() => signCookieValue(env, { email, exp: nowSec + ttl }))
  if (token === undefined) return yield* refuse(500, 'auth_not_configured')
  return redirect(safeNext(next), cookieHeader(teamCookieName, token, ttl, url))
})

const handleOtpRequest = Effect.fn('crit.auth.otpRequest')(function* (request: Request, env: Env, url: URL) {
  if (!hasEmailOtp(env)) return yield* refuse(404, 'not_found')
  yield* fromSameOrigin(request, url)
  const get = yield* readForm(request)
  const email = get('email').toLowerCase()
  const next = safeNext(get('next'))
  const now = yield* DateTime.now
  const nowMs = DateTime.toEpochMillis(now)
  const bucket = `otp-req:${clientIp(request)}`
  if (yield* isRateLimited(env.DB, bucket, nowMs)) {
    return loginPage(env, next, { error: 'Too many code requests. Please wait 15 minutes.' }, 429)
  }
  const allowed = teamEmailsOf(env)
  const mailer = env.AUTH_EMAIL
  const from = env.AUTH_EMAIL_FROM
  if (email !== '' && allowed.includes(email) && mailer !== undefined && from !== undefined) {
    const code = randomOtpCode()
    const codeHash = yield* attempt(() => hashOtp(email, code))
    const expiresAt = DateTime.formatIso(DateTime.add(now, { minutes: 10 }))
    yield* storeOtpCode(env.DB, randomId(), email, codeHash, expiresAt, DateTime.formatIso(now))
    const sent = yield* attempt(() =>
      mailer.send({
        from,
        to: email,
        subject: `${code} is your ${env.TITLE} sign-in code`,
        text: `Your 6-digit sign-in code for ${env.TITLE} (${url.origin}) is: ${code}\n\nThis code expires in 10 minutes.`,
      }),
    ).pipe(
      Effect.as(true),
      Effect.catchTag('Unavailable', (failure) =>
        Effect.logError('crit otp email send failed', failure.cause).pipe(Effect.as(false)),
      ),
    )
    if (!sent) {
      return loginPage(
        env,
        next,
        {
          error: hasTeamPassword(env)
            ? 'Could not deliver the 6-digit email code right now. Please sign in with the team password below.'
            : 'Could not deliver the 6-digit email code right now. Please try again shortly.',
        },
        503,
      )
    }
  }
  yield* recordAuthFailure(env.DB, bucket, DateTime.formatIso(now), nowMs)
  return redirect(`/_crit/login?next=${encodeURIComponent(next)}&sent=${encodeURIComponent(email)}`)
})

const handleOtpVerify = Effect.fn('crit.auth.otpVerify')(function* (request: Request, env: Env, url: URL) {
  if (!hasEmailOtp(env)) return yield* refuse(404, 'not_found')
  yield* fromSameOrigin(request, url)
  const get = yield* readForm(request)
  const email = get('email').toLowerCase()
  const code = get('code').replace(/[\s-]+/gu, '')
  const next = safeNext(get('next'))
  const now = yield* DateTime.now
  const nowMs = DateTime.toEpochMillis(now)
  const bucket = `otp-ver:${clientIp(request)}:${email}`
  if (yield* isRateLimited(env.DB, bucket, nowMs)) {
    return loginPage(
      env,
      next,
      { error: 'Too many attempts. Wait 15 minutes or request a new code.', sentEmail: email },
      429,
    )
  }
  const codeHash = yield* attempt(() => hashOtp(email, code))
  const ok = yield* consumeOtpCode(env.DB, email, codeHash, DateTime.formatIso(now))
  if (!ok) {
    yield* recordAuthFailure(env.DB, bucket, DateTime.formatIso(now), nowMs)
    return loginPage(env, next, { error: 'Invalid or expired code.', sentEmail: email }, 401)
  }
  yield* clearAuthFailures(env.DB, bucket)
  return yield* issueTeamCookie(env, url, email, next)
})

const handleTeamPassword = Effect.fn('crit.auth.teamPassword')(function* (request: Request, env: Env, url: URL) {
  if (!hasTeamPassword(env)) return yield* refuse(404, 'not_found')
  yield* fromSameOrigin(request, url)
  const get = yield* readForm(request)
  const email = get('email').toLowerCase()
  const password = get('password')
  const next = safeNext(get('next'))
  const now = yield* DateTime.now
  const nowMs = DateTime.toEpochMillis(now)
  const bucket = `team-pw:${clientIp(request)}`
  if (yield* isRateLimited(env.DB, bucket, nowMs)) {
    return loginPage(env, next, { error: 'Too many failed sign-in attempts. Please wait 15 minutes.' }, 429)
  }
  const allowed = teamEmailsOf(env)
  const emailOk = email !== '' && (allowed.length === 0 || allowed.includes(email))
  const passOk = yield* attempt(() => secretEqual(password, env.TEAM_PASSWORD ?? ''))
  if (!emailOk || !passOk) {
    yield* recordAuthFailure(env.DB, bucket, DateTime.formatIso(now), nowMs)
    return loginPage(env, next, { error: 'Invalid team email or password.' }, 401)
  }
  yield* clearAuthFailures(env.DB, bucket)
  return yield* issueTeamCookie(env, url, email, next)
})

const handlePartnerPassword = Effect.fn('crit.auth.partnerPassword')(function* (
  request: Request,
  env: Env,
  url: URL,
  slug: string,
) {
  yield* fromSameOrigin(request, url)
  const row = yield* activePagePassword(env.DB, slug)
  if (Option.isNone(row)) return yield* refuse(404, 'not_found')
  const get = yield* readForm(request)
  const password = get('password')
  const name = get('name').slice(0, 60) || 'Partner'
  const now = yield* DateTime.now
  const nowMs = DateTime.toEpochMillis(now)
  const bucket = `page-pw:${clientIp(request)}:${slug}`
  if (yield* isRateLimited(env.DB, bucket, nowMs)) {
    return partnerGatePage(env.TITLE, slug, slug, 'Too many wrong passwords. Please wait 15 minutes.', 429)
  }
  const digest = yield* attempt(() => hashPassword(row.value.salt, password))
  const ok = yield* attempt(() => secretEqual(digest, row.value.hash))
  if (!ok) {
    yield* recordAuthFailure(env.DB, bucket, DateTime.formatIso(now), nowMs)
    return partnerGatePage(env.TITLE, slug, slug, 'Wrong password. Please try again.', 401)
  }
  yield* clearAuthFailures(env.DB, bucket)
  const ttl = sessionSecondsOf(env)
  const nowSec = Math.floor(nowMs / 1000)
  const token = yield* attempt(() => signCookieValue(env, { slug, ver: row.value.version, name, exp: nowSec + ttl }))
  if (token === undefined) return yield* refuse(500, 'auth_not_configured')
  return redirect(`/${slug}/`, cookieHeader(partnerCookieName(slug), token, ttl, url))
})

const serveLoginGet = (env: Env, url: URL) => {
  if (!hasBuiltinAuth(env)) return undefined
  const sent = url.searchParams.get('sent')?.trim().toLowerCase() || undefined
  return Effect.succeed(loginPage(env, url.searchParams.get('next') ?? '/', sent ? { sentEmail: sent } : {}))
}

export const authRoute = (request: Request, env: Env, url: URL) => {
  const path = url.pathname
  if (path === '/_crit/login' && (request.method === 'GET' || request.method === 'HEAD')) return serveLoginGet(env, url)
  if (request.method !== 'POST') return undefined
  if (path === '/_crit/logout') {
    return Effect.gen(function* () {
      yield* fromSameOrigin(request, url)
      return redirect('/_crit/login', cookieHeader(teamCookieName, '', 0, url))
    })
  }
  if (path === '/_crit/auth/otp/request') return handleOtpRequest(request, env, url)
  if (path === '/_crit/auth/otp/verify') return handleOtpVerify(request, env, url)
  if (path === '/_crit/auth/password') return handleTeamPassword(request, env, url)
  const pageMatch = /^\/_crit\/auth\/page\/([a-z0-9_][a-z0-9_-]{0,79})$/u.exec(path)
  return pageMatch === null ? undefined : handlePartnerPassword(request, env, url, pageMatch[1] ?? '')
}
