/**
 * Native workerd journey test for crit's 3-tier built-in auth (`access.kind === 'builtin'`):
 * - Tier 1: Team login via Team Password AND 6-digit Email OTP (using Alchemy's local SendEmail simulator)
 * - Tier 2: Per-page Partner Password at `/<slug>/` (scoped to one page, invalidated on rotate/clear, rate-limited)
 * - Tier 3: Public page at `/p/<slug>/` (open to everyone)
 */
import { expect } from 'bun:test'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Test from '@alchemy.run/test/Bun'
import * as Alchemy from 'alchemy'
import { Effect, Schema } from 'effect'
import type { SiteConfig } from '../crit.config.ts'
import { call, type Instance } from '../scripts/client.ts'
import type { PageFile } from '../scripts/guards.ts'
import { publish } from '../scripts/publisher.ts'
import { randomToken } from '../src/Crypto.ts'
import { PasswordResponse } from '../src/Model.ts'
import { resources } from '../stack.ts'

const publishToken = `${randomToken()}${randomToken()}`
const teamPassword = 'team-secret-passphrase'
process.env['CRIT_PUBLISH_TOKEN'] = publishToken
process.env['CRIT_TEAM_PASSWORD'] = teamPassword
process.env['CRIT_SESSION_SECRET'] = `${randomToken()}${randomToken()}`

const site: SiteConfig = {
  name: 'crit-builtin-native',
  title: 'Builtin Studio',
  lead: '3-tier auth journey.',
  account: '00000000000000000000000000000000',
  domain: undefined,
  access: {
    kind: 'builtin',
    emails: ['mira@example.com'],
    sessionDays: 30,
    emailFrom: 'noreply@example.com',
  },
  storage: 'd1',
  publicPages: true,
  outsiders: 'comment',
  expiryDays: 0,
  linkDays: 30,
  names: { 'mira@example.com': 'Mira' },
  credentials: '.local/cloud.env',
  publishEnv: '.local/crit.env',
}

const Stack = Alchemy.Stack(
  'CritBuiltinNative',
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  resources(site),
)

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  stage: 'crit-builtin-native',
  dev: true,
  providers: Cloudflare.providers(),
  state: Alchemy.localState(),
  sidecar: { omitEnv: ['CLOUDFLARE_'] },
})

const stack = beforeAll(deploy(Stack), { timeout: 180_000 })
afterAll(destroy(Stack), { timeout: 60_000 })

const bytes = (value: string) => new TextEncoder().encode(value)
const pageFiles = (title: string): ReadonlyArray<PageFile> => [
  {
    path: 'index.html',
    bytes: bytes(
      `<!doctype html><title>${title}</title><meta name="description" content="${title}"><meta name="date" content="2026-11-29"><h1>${title}</h1>`,
    ),
    contentType: 'text/html; charset=utf-8',
  },
]

const postForm = (url: string, origin: string, fields: Record<string, string>, cookie?: string) => {
  const form = new URLSearchParams(fields)
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    origin,
    'sec-fetch-site': 'same-origin',
  }
  if (cookie !== undefined) headers['cookie'] = cookie
  return fetch(url, { method: 'POST', redirect: 'manual', headers, body: form.toString() })
}

const cookieFrom = (res: Response): string => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

const findLatestEmailCode = (): string => {
  const emailDir = join(process.cwd(), '.alchemy', 'local', 'email', 'text')
  const files = readdirSync(emailDir)
    .filter((name) => name.endsWith('.txt'))
    .toSorted()
  const latest = files.at(-1)
  if (latest === undefined) throw new Error(`No local email captured in ${emailDir}`)
  const text = readFileSync(join(emailDir, latest), 'utf8')
  const match = /\b(\d{6})\b/u.exec(text)
  if (match === null) throw new Error(`No 6-digit code in ${latest}: ${text}`)
  return match[1] ?? ''
}

const runTeamAuthChecks = async (url: string) => {
  const anonIndex = await fetch(`${url}/`, { redirect: 'manual' })
  expect(anonIndex.status).toBe(302)
  expect(anonIndex.headers.get('location')).toBe('/_crit/login?next=%2F')

  const pubRes = await fetch(`${url}/p/open-demo/`)
  expect(pubRes.status).toBe(200)
  expect(await pubRes.text()).toContain('Open Demo')

  const badPw = await postForm(`${url}/_crit/auth/password`, url, {
    email: 'mira@example.com',
    password: 'wrong-password',
    next: '/secret-team/',
  })
  expect(badPw.status).toBe(401)

  const goodPw = await postForm(`${url}/_crit/auth/password`, url, {
    email: 'mira@example.com',
    password: teamPassword,
    next: '/secret-team/',
  })
  expect(goodPw.status).toBe(303)
  expect(goodPw.headers.get('location')).toBe('/secret-team/')
  const teamCookie = cookieFrom(goodPw)
  expect(teamCookie.startsWith('crit_session=')).toBe(true)

  const teamDoc = await fetch(`${url}/secret-team/`, { headers: { cookie: teamCookie } })
  expect(teamDoc.status).toBe(200)
  expect(await teamDoc.text()).toContain('Secret Team')

  const out = await postForm(`${url}/_crit/logout`, url, {}, teamCookie)
  expect(out.status).toBe(303)
  expect(out.headers.get('set-cookie')).toContain('Max-Age=0')
}

const runOtpChecks = async (url: string) => {
  const loginRes = await fetch(`${url}/_crit/login?next=%2F`)
  expect(loginRes.status).toBe(200)
  expect(loginRes.headers.get('referrer-policy')).toBe('same-origin')

  const crossSiteNullOrigin = await fetch(`${url}/_crit/auth/otp/request`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'null',
      'sec-fetch-site': 'cross-site',
    },
    body: new URLSearchParams({ email: 'mira@example.com', next: '/' }).toString(),
  })
  expect(crossSiteNullOrigin.status).toBe(403)

  const bareNullOrigin = await fetch(`${url}/_crit/auth/otp/request`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'null',
    },
    body: new URLSearchParams({ email: 'mira@example.com', next: '/' }).toString(),
  })
  expect(bareNullOrigin.status).toBe(403)

  const emailDir = join(process.cwd(), '.alchemy', 'local', 'email')
  try {
    rmSync(emailDir, { recursive: true, force: true })
  } catch {
    // ignore if absent
  }
  const otpReq = await postForm(`${url}/_crit/auth/otp/request`, 'null', { email: 'mira@example.com', next: '/' })
  expect(otpReq.status).toBe(303)
  expect(otpReq.headers.get('location')).toBe('/_crit/login?next=%2F&sent=mira%40example.com')
  const code1 = findLatestEmailCode()
  expect(code1).toMatch(/^\d{6}$/u)

  // Requesting a second code (e.g. double-tap) must NOT invalidate the still-fresh first code
  const otpReq2 = await postForm(`${url}/_crit/auth/otp/request`, url, { email: 'mira@example.com', next: '/' })
  expect(otpReq2.status).toBe(303)

  const otpBad = await postForm(`${url}/_crit/auth/otp/verify`, url, {
    email: 'mira@example.com',
    code: '000000',
    next: '/',
  })
  expect(otpBad.status).toBe(401)

  const otpGood = await postForm(`${url}/_crit/auth/otp/verify`, url, {
    email: 'mira@example.com',
    code: ` ${code1.slice(0, 3)} ${code1.slice(3)} `,
    next: '/',
  })
  expect(otpGood.status).toBe(303)
  const otpCookie = cookieFrom(otpGood)
  const idx = await fetch(`${url}/`, { headers: { cookie: otpCookie } })
  expect(idx.status).toBe(200)
  expect(await idx.text()).toContain('<title>Builtin Studio</title>')
  const feedRes = await fetch(`${url}/_crit/api/feed`, { headers: { cookie: otpCookie } })
  expect(feedRes.status).toBe(200)
  expect(await feedRes.text()).toContain('Secret Team')

  const otpReplay = await postForm(`${url}/_crit/auth/otp/verify`, url, {
    email: 'mira@example.com',
    code: code1,
    next: '/',
  })
  expect(otpReplay.status).toBe(401)
}

const runPartnerChecks = async (to: Instance) => {
  const { url } = to
  const pwSet = Schema.decodeUnknownSync(PasswordResponse)(
    await call(to, {
      method: 'POST',
      path: '/api/pages/partner-doc/password',
      json: { password: 'alan-d36', days: 30 },
    }),
  )
  expect(pwSet.hasPassword).toBe(true)
  expect(pwSet.version).toBe(1)

  const gate = await fetch(`${url}/partner-doc/`, { redirect: 'manual' })
  expect(gate.status).toBe(401)
  expect(await gate.text()).toContain('Enter the partner password')

  const wrongPartner = await postForm(`${url}/_crit/auth/page/partner-doc`, url, { name: 'Alan', password: 'wrong' })
  expect(wrongPartner.status).toBe(401)

  const rightPartner = await postForm(`${url}/_crit/auth/page/partner-doc`, url, {
    name: 'Alan',
    password: 'alan-d36',
  })
  expect(rightPartner.status).toBe(303)
  const partnerCookie = cookieFrom(rightPartner)
  expect(partnerCookie.startsWith('crit_page_partner-doc=')).toBe(true)

  const partnerOk = await fetch(`${url}/partner-doc/`, { headers: { cookie: partnerCookie } })
  expect(partnerOk.status).toBe(200)
  expect(await partnerOk.text()).toContain('Partner Doc')

  expect((await fetch(`${url}/`, { redirect: 'manual', headers: { cookie: partnerCookie } })).status).toBe(302)
  expect((await fetch(`${url}/secret-team/`, { redirect: 'manual', headers: { cookie: partnerCookie } })).status).toBe(
    302,
  )

  const pwRotated = Schema.decodeUnknownSync(PasswordResponse)(
    await call(to, { method: 'POST', path: '/api/pages/partner-doc/password', json: { password: 'new-pass-2' } }),
  )
  expect(pwRotated.version).toBe(2)
  expect((await fetch(`${url}/partner-doc/`, { redirect: 'manual', headers: { cookie: partnerCookie } })).status).toBe(
    401,
  )

  for (let i = 0; i < 5; i += 1) {
    await postForm(`${url}/_crit/auth/page/partner-doc`, url, { password: `bad-${i}` })
  }
  const locked = await postForm(`${url}/_crit/auth/page/partner-doc`, url, { password: 'new-pass-2' })
  expect(locked.status).toBe(429)

  const cleared = Schema.decodeUnknownSync(PasswordResponse)(
    await call(to, { method: 'DELETE', path: '/api/pages/partner-doc/password' }),
  )
  expect(cleared.hasPassword).toBe(false)
  const backToTeam = await fetch(`${url}/partner-doc/`, { redirect: 'manual' })
  expect(backToTeam.status).toBe(302)
  expect(backToTeam.headers.get('location')).toContain('/_crit/login')
}

test(
  '3-tier built-in auth: team password, 6-digit OTP, per-page partner password, and public page',
  Effect.gen(function* () {
    const { url: rawUrl } = yield* stack
    const url = rawUrl.replace(/\/+$/u, '')
    const to: Instance = { url, token: publishToken }
    yield* Effect.promise(async () => {
      await publish(to, 'secret-team', pageFiles('Secret Team'))
      await publish(to, 'partner-doc', pageFiles('Partner Doc'))
      await publish(to, 'open-demo', pageFiles('Open Demo'), { visibility: 'public' })
      await runTeamAuthChecks(url)
      await runOtpChecks(url)
      await runPartnerChecks(to)
    })
  }),
  { timeout: 120_000 },
)
