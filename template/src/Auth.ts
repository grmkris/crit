/**
 * `@yielded/auth` runtime for crit:
 * - Stateful D1 sessions (`__Host-crit-session` on HTTPS, `crit-session` on HTTP loopback)
 * - 6-digit Email OTP verification issuing genuine `@yielded/auth` stateful sessions
 * - WebAuthn Passkeys (sign-in + enrollment + management) via `@yielded/auth-simplewebauthn/Server`
 */
import { Auth, Http, Passkey, Schema as AuthSchema, Sessions } from '@yielded/auth'
import * as WebCrypto from '@yielded/auth/WebCrypto'
import * as SimpleWebAuthnServer from '@yielded/auth-simplewebauthn/Server'
import { DateTime, Effect, Layer, Option, Redacted, Schema } from 'effect'
import * as HttpRouter from 'effect/http/HttpRouter'
import * as HttpServer from 'effect/http/HttpServer'
import { batch } from 'reylo'
import deleteSessionById from '../sql/auth/delete_session_by_id.sql'
import incAttempt from '../sql/auth/inc_attempt.sql'
import insertCode from '../sql/auth/insert_code.sql'
import markCodeUsed from '../sql/auth/mark_code_used.sql'
import markEmailCodesUsed from '../sql/auth/mark_email_codes_used.sql'
import readAccount from '../sql/auth/read_account.sql'
import readActiveCode from '../sql/auth/read_active_code.sql'
import readAttempt from '../sql/auth/read_attempt.sql'
import resetAttempt from '../sql/auth/reset_attempt.sql'
import upsertAccount from '../sql/auth/upsert_account.sql'
import upsertCredential from '../sql/auth/upsert_credential.sql'
import { makeAuthPersistenceLayer } from './AuthPersistence.ts'
import { AccountClaims, AppAuth, authCsrf, authRequirement, sessionConfig, sessionCookieName } from './AuthSchema.ts'
import { nameOf } from './Comments.ts'
import { deriveKeyBase64Url, randomCode6, randomId, readCookie, sha256Hex } from './Crypto.ts'
import { type Env, hasTeam, sessionDaysOf, sessionSecretOf, teamEmailsOf } from './Env.ts'
import { attempt, bodyOf, guardHeaders, json, notFound, refuse, Unavailable } from './Http.ts'

export interface HumanSession {
  readonly subjectId: string
  readonly email: string
  readonly name: string
}

const EmailRequestBody = Schema.Struct({ email: Schema.String })
const EmailVerifyBody = Schema.Struct({ email: Schema.String, code: Schema.String })

const isLoopbackHost = (hostname: string): boolean =>
  hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]'

const isSecureOrigin = (url: URL): boolean => url.protocol === 'https:'

const normalizeEmail = (raw: string): string | undefined => {
  const clean = raw.trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(clean) && clean.length <= 160 ? clean : undefined
}

const checkCsrf = (request: Request) => {
  const csrf = request.headers.get(authCsrf.header)
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  const expectedOrigin = new URL(request.url).origin
  if (csrf === authCsrf.value) return Effect.void
  if (origin === expectedOrigin || (origin === 'null' && site === 'same-origin')) return Effect.void
  return refuse(403, 'cross_site')
}

const ensureAuthAccounts = Effect.fn('crit.auth.ensureAccounts')(function* (env: Env) {
  const emails = teamEmailsOf(env)
  if (emails.length === 0) return
  const stmts = emails.flatMap((email) => [
    upsertAccount.bindParams({ id: email, email, name: nameOf(env, email) }),
    upsertCredential.bindParams({ credential_id: `email-otp:${email}`, subject_id: email }),
  ])
  yield* attempt(() => batch(env.DB, stmts))
})

const makePasskeyClaimsLayer = (db: D1Database) =>
  Layer.succeed(
    AppAuth.strategies.passkey.SessionClaims,
    AppAuth.strategies.passkey.SessionClaims.of({
      resolve: ({ subjectId }) =>
        Effect.tryPromise({
          try: () => readAccount.run(db, { id: subjectId }),
          catch: () => Passkey.PasskeyUnavailable.make({}),
        }).pipe(
          Effect.flatMap((acc) => {
            if (acc === null || acc.enabled !== 1) return Effect.fail(Passkey.PasskeyUnavailable.make({}))
            return Schema.decodeUnknownEffect(AccountClaims)({ email: acc.email, name: acc.name }).pipe(
              Effect.mapError(() => Passkey.PasskeyUnavailable.make({})),
            )
          }),
        ),
    }),
  )

const passkeyActionEvidenceLayer = Layer.succeed(
  Passkey.PasskeyActionEvidence,
  Passkey.PasskeyActionEvidence.of({
    verify: ({ invocation, challenge }) =>
      Effect.gen(function* () {
        if (!('subjectId' in invocation) || invocation.subjectId !== challenge.revision.subjectId) {
          return yield* Passkey.PasskeyActionRequired.make({})
        }
        const now = yield* DateTime.now
        const credId = `email-otp:${invocation.subjectId}`
        const credentials = challenge.revision.credentials.some((item) => item.credentialId === credId)
          ? challenge.revision.credentials
          : [
              ...challenge.revision.credentials,
              { credentialId: credId, revision: Sessions.SecurityRevision.make('rev-1') },
            ]
        return {
          evidence: Sessions.AuthenticationEvidence.make({
            revision: {
              subjectId: challenge.revision.subjectId,
              securityRevision: challenge.revision.securityRevision,
              credentials,
            },
            flowId: Sessions.AuthenticationFlowId.make(String(challenge.flowId)),
            bindingDigest: challenge.bindingDigest,
            proofs: [
              {
                method: 'session',
                credentialId: credId,
                factors: ['possession'],
                userVerified: false,
                phishingResistant: false,
                verifiedAt: now,
              },
            ],
          }),
          requirement: authRequirement,
        }
      }),
  }),
)

const buildAuthRuntime = (env: Env, url: URL) =>
  Effect.gen(function* () {
    const secret = sessionSecretOf(env)
    const reqKey = yield* attempt(() => deriveKeyBase64Url(secret, 'request-binding'))
    const authSecret = Redacted.make(yield* attempt(() => deriveKeyBase64Url(secret, 'auth-secret')))
    const secure = isSecureOrigin(url)
    const http = Http.make(AppAuth, {
      origin: url.origin,
      cookie: { name: sessionCookieName(secure), secure, sameSite: 'lax' },
      csrf: authCsrf,
    })
    const passkeyConfig = Passkey.PasskeyConfig.layer({
      id: url.hostname,
      name: env.TITLE || 'crit',
      origins: [url.origin],
      developmentLocalhost: isLoopbackHost(url.hostname),
    })
    const core = Layer.mergeAll(
      Auth.RequestBindingConfig.layer({
        lifetimeMillis: 1_800_000,
        generation: 1,
        keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', material: Redacted.make(reqKey) }] },
      }),
      passkeyConfig,
      SimpleWebAuthnServer.layer.pipe(Layer.provide(passkeyConfig)),
      passkeyActionEvidenceLayer,
      WebCrypto.layer,
      Auth.AuthConfig.layer({ secret: authSecret }),
    )
    const persistence = makeAuthPersistenceLayer(env.DB).pipe(Layer.provide(WebCrypto.layer))
    const sessionLayer = AppAuth.sessions.layer(sessionConfig.policy(AppAuth.sessions.moduleId))
    const dependencies = http.layer.pipe(
      Layer.provideMerge(AppAuth.layer),
      Layer.provideMerge(sessionLayer),
      Layer.provide(makePasskeyClaimsLayer(env.DB)),
      Layer.provideMerge(persistence),
      Layer.provideMerge(core),
    )
    return { http, dependencies, secure }
  })

const buildAuthContext = (env: Env, url: URL) =>
  Effect.gen(function* () {
    const rt = yield* buildAuthRuntime(env, url)
    return yield* Layer.build(rt.dependencies).pipe(Effect.mapError((cause) => new Unavailable({ cause })))
  })

export const verifyHumanSession = Effect.fn('crit.auth.verifySession')(function* (request: Request, env: Env) {
  if (!hasTeam(env)) return undefined
  const url = new URL(request.url)
  const secure = isSecureOrigin(url)
  const raw = readCookie(request, sessionCookieName(secure))
  if (raw === undefined || raw === '') return undefined
  const allowed = new Set(teamEmailsOf(env))
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const ctx = yield* buildAuthContext(env, url)
      const api = yield* Effect.provide(AppAuth, ctx)
      return yield* api.verifySession(Redacted.make(raw)).pipe(
        Effect.map((session): HumanSession | undefined => {
          const email = session.claims.email.toLowerCase()
          if (allowed.size > 0 && !allowed.has(email)) return undefined
          return { subjectId: session.subjectId, email, name: session.claims.name }
        }),
        Effect.catch(() => Effect.succeed(undefined)),
      )
    }),
  )
})

const checkRateLimit = Effect.fn('crit.auth.rateLimit')(function* (
  db: D1Database,
  bucket: string,
  maxAttempts: number,
  windowMinutes: number,
) {
  const now = yield* DateTime.now
  const nowIso = DateTime.formatIso(now)
  const cutoffIso = DateTime.formatIso(DateTime.subtract(now, { minutes: windowMinutes }))
  const row = yield* attempt(() => readAttempt.run(db, { bucket }))
  if (row !== null && row.window_start >= cutoffIso) {
    if (row.failures >= maxAttempts) return yield* refuse(429, 'rate_limited')
    yield* attempt(() => incAttempt.run(db, { bucket }))
    return
  }
  yield* attempt(() => resetAttempt.run(db, { bucket, window_start: nowIso }))
})

const makeSessionCookie = (name: string, value: string, maxAgeSeconds: number, secure: boolean): string => {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

const establishEmailSession = Effect.fn('crit.auth.establishEmailSession')(function* (
  env: Env,
  url: URL,
  email: string,
  name: string,
) {
  const now = yield* DateTime.now
  const flowId = Sessions.AuthenticationFlowId.make(randomId())
  const bindingHash = yield* attempt(() => sha256Hex(`email-otp:${email}:${flowId}`))
  const subjectId = AuthSchema.SubjectId.make(email)
  const credId = `email-otp:${email}`
  const evidence = Sessions.AuthenticationEvidence.make({
    revision: {
      subjectId,
      securityRevision: Sessions.SecurityRevision.make('rev-1'),
      credentials: [{ credentialId: credId, revision: Sessions.SecurityRevision.make('rev-1') }],
    },
    flowId,
    bindingDigest: AuthSchema.TokenDigest.make(bindingHash),
    proofs: [
      {
        method: 'email-otp',
        credentialId: credId,
        factors: ['possession'],
        userVerified: false,
        phishingResistant: false,
        verifiedAt: now,
      },
    ],
  })
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const ctx = yield* buildAuthContext(env, url)
      const prepared = yield* Effect.provide(
        Effect.flatMap(AppAuth.sessions.SessionStrategy, (strategy) =>
          strategy.prepareEstablish({ evidence, claims: { email, name }, requirement: authRequirement }),
        ),
        ctx,
      ).pipe(Effect.mapError((cause) => new Unavailable({ cause })))
      const result = yield* prepared.read.pipe(Effect.mapError((cause) => new Unavailable({ cause })))
      for (const cmd of result.credentialCommands) {
        if ('credential' in cmd && cmd.slot === 'session') return Redacted.value(cmd.credential)
      }
      return yield* Effect.fail(new Unavailable({ cause: 'session strategy did not emit session credential' }))
    }),
  )
})

const handleEmailRequest = Effect.fn('crit.auth.emailRequest')(function* (request: Request, env: Env) {
  yield* checkCsrf(request)
  const body = yield* bodyOf(request, Schema.decodeUnknownOption(EmailRequestBody), 'invalid_email')
  const email = normalizeEmail(body.email)
  if (email === undefined) return yield* refuse(400, 'invalid_email')
  const ip = request.headers.get('cf-connecting-ip') ?? 'local'
  yield* checkRateLimit(env.DB, `otp-req:${ip}`, 12, 15)
  yield* checkRateLimit(env.DB, `otp-req:${email}`, 6, 15)
  const allowed = teamEmailsOf(env)
  if (!allowed.includes(email)) return json({ ok: true })
  const code = randomCode6()
  const codeHash = yield* attempt(() => sha256Hex(`otp:${email}:${code}`))
  const now = yield* DateTime.now
  const nowIso = DateTime.formatIso(now)
  const expiresAt = DateTime.formatIso(DateTime.add(now, { minutes: 10 }))
  yield* attempt(() =>
    insertCode.run(env.DB, { id: randomId(), email, code_hash: codeHash, expires_at: expiresAt, created_at: nowIso }),
  )
  const sender = env.SEND_EMAIL
  const from = env.AUTH_EMAIL_FROM ?? ''
  if (sender !== undefined && from !== '') {
    const sent = yield* attempt(() =>
      sender.send({
        from: { email: from, name: env.TITLE || 'crit' },
        to: email,
        subject: `${code} is your ${env.TITLE || 'crit'} sign-in code`,
        text: `Your ${env.TITLE || 'crit'} sign-in code is: ${code}\n\nThis code expires in 10 minutes.`,
      }),
    ).pipe(
      Effect.as(true),
      Effect.catchTag('Unavailable', (failure) =>
        Effect.logError('crit otp email send failed', failure.cause).pipe(Effect.as(false)),
      ),
    )
    if (!sent) return yield* refuse(503, 'email_delivery_failed', 'Could not send sign-in code right now.')
  }
  return json({ ok: true })
})

const handleEmailVerify = Effect.fn('crit.auth.emailVerify')(function* (request: Request, env: Env) {
  yield* checkCsrf(request)
  const body = yield* bodyOf(request, Schema.decodeUnknownOption(EmailVerifyBody), 'invalid_code')
  const email = normalizeEmail(body.email)
  const code = body.code.trim().replaceAll(/[\s-]+/gu, '')
  if (email === undefined || !/^\d{6}$/u.test(code)) return yield* refuse(400, 'invalid_code')
  yield* checkRateLimit(env.DB, `otp-ver:${email}`, 12, 15)
  if (!teamEmailsOf(env).includes(email)) return yield* refuse(401, 'invalid_code')
  const nowIso = DateTime.formatIso(yield* DateTime.now)
  const codeHash = yield* attempt(() => sha256Hex(`otp:${email}:${code}`))
  const row = yield* attempt(() => readActiveCode.run(env.DB, { email, code_hash: codeHash, now_iso: nowIso }))
  if (row === null) return yield* refuse(401, 'invalid_code')
  const marked = yield* attempt(() => markCodeUsed.run(env.DB, { id: row.id, used_at: nowIso }))
  if (marked === null) return yield* refuse(401, 'invalid_code')
  yield* attempt(() => markEmailCodesUsed.run(env.DB, { email, used_at: nowIso }))
  yield* ensureAuthAccounts(env)
  const url = new URL(request.url)
  const name = nameOf(env, email)
  const credential = yield* establishEmailSession(env, url, email, name)
  const secure = isSecureOrigin(url)
  const maxAge = sessionDaysOf(env) * 86_400
  const response = json({ ok: true, user: { email, name } })
  response.headers.append('set-cookie', makeSessionCookie(sessionCookieName(secure), credential, maxAge, secure))
  return response
})

const handleLogout = Effect.fn('crit.auth.logout')(function* (request: Request, env: Env) {
  yield* checkCsrf(request)
  const url = new URL(request.url)
  const secure = isSecureOrigin(url)
  const cookieName = sessionCookieName(secure)
  const raw = readCookie(request, cookieName)
  if (raw !== undefined && raw !== '') {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const ctx = yield* buildAuthContext(env, url)
        const api = yield* Effect.provide(AppAuth, ctx)
        const verified = yield* api.verifySession(Redacted.make(raw)).pipe(Effect.option)
        if (Option.isSome(verified)) {
          yield* attempt(() => deleteSessionById.run(env.DB, { session_id: verified.value.sessionId }))
        }
      }),
    ).pipe(Effect.ignore)
  }
  const response = json({ ok: true })
  response.headers.append('set-cookie', makeSessionCookie(cookieName, '', 0, secure))
  return response
})

const forwardToYieldedHttp = Effect.fn('crit.auth.forwardYielded')(function* (request: Request, env: Env) {
  yield* ensureAuthAccounts(env)
  const url = new URL(request.url)
  const rt = yield* buildAuthRuntime(env, url)
  const webHandler = HttpRouter.toWebHandler(
    rt.http.routes().pipe(Layer.provide(rt.dependencies), Layer.provide(HttpServer.layerServices)),
    { disableLogger: true },
  )
  try {
    const res = yield* attempt(() => webHandler.handler(request))
    const headers = new Headers(res.headers)
    for (const [k, v] of Object.entries(guardHeaders)) headers.set(k, v)
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  } finally {
    yield* attempt(() => webHandler.dispose()).pipe(Effect.ignore)
  }
})

export const handleAuth = Effect.fn('crit.auth.handle')(function* (request: Request, env: Env) {
  if (!hasTeam(env)) return notFound()
  const url = new URL(request.url)
  const path = url.pathname
  if (path === '/api/auth/me' && request.method === 'GET') {
    const session = yield* verifyHumanSession(request, env)
    if (session === undefined) return json({ authenticated: false, csrfHeader: authCsrf.header })
    return json({
      authenticated: true,
      user: { email: session.email, name: session.name },
      csrfHeader: authCsrf.header,
    })
  }
  if (path === '/api/auth/email/request' && request.method === 'POST') return yield* handleEmailRequest(request, env)
  if (path === '/api/auth/email/verify' && request.method === 'POST') return yield* handleEmailVerify(request, env)
  if (path === '/api/auth/logout' && request.method === 'POST') return yield* handleLogout(request, env)
  if (path.startsWith('/api/auth/')) return yield* forwardToYieldedHttp(request, env)
  return notFound()
})
