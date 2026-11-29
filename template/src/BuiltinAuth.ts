/**
 * Built-in cookie auth for crit sites that do not sit behind Cloudflare Zero Trust Access.
 *
 * - Tier 1 (team): `crit_session` HttpOnly HMAC-SHA256 cookie carrying `{ email, exp }`.
 * - Tier 2 (partner): `crit_page_<slug>` HttpOnly HMAC-SHA256 cookie carrying `{ slug, ver, name, exp }`.
 *   Bound strictly to one page and its password version, so rotating or clearing a password invalidates old cookies.
 */
import { Option, Schema } from 'effect'
import { fromBase64Url, sha256Hex } from './Crypto.ts'
import type { Env } from './Env.ts'

export type AuthEnv = Pick<Env, 'SESSION_SECRET' | 'PUBLISH_TOKEN' | 'TEAM_EMAILS' | 'SESSION_DAYS'>

const TeamPayload = Schema.Struct({
  email: Schema.String,
  exp: Schema.Number,
})

const PartnerPayload = Schema.Struct({
  slug: Schema.String,
  ver: Schema.Int,
  name: Schema.String,
  exp: Schema.Number,
})

const TeamEmails = Schema.fromJsonString(Schema.Array(Schema.String))
const decodeTeamEmails = Schema.decodeUnknownOption(TeamEmails)
const decodeTeamPayload = Schema.decodeUnknownOption(Schema.fromJsonString(TeamPayload))
const decodePartnerPayload = Schema.decodeUnknownOption(Schema.fromJsonString(PartnerPayload))

export const teamCookieName = 'crit_session'
export const partnerCookieName = (slug: string): string => `crit_page_${slug}`

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCodePoint(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '')

const hmacKey = async (env: AuthEnv): Promise<CryptoKey | undefined> => {
  const secret = (env.SESSION_SECRET ?? '') !== '' ? (env.SESSION_SECRET ?? '') : (env.PUBLISH_TOKEN ?? '')
  if (secret === '') return undefined
  const raw = new TextEncoder().encode(`crit-hmac-v1:${secret}`)
  const copy = new Uint8Array(raw.byteLength)
  copy.set(raw)
  return crypto.subtle.importKey('raw', copy, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

/** Constant-time equality over SHA-256 digests so lengths and prefixes never leak. */
export const secretEqual = async (left: string, right: string): Promise<boolean> => {
  const [a, b] = await Promise.all([sha256Hex(`eq:${left}`), sha256Hex(`eq:${right}`)])
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export const hashPassword = (salt: string, password: string): Promise<string> =>
  sha256Hex(`crit-pw:${salt}:${password}`)

export const hashOtp = (email: string, code: string): Promise<string> =>
  sha256Hex(`crit-otp:${email.toLowerCase()}:${code.trim()}`)

/** Uniform 6-digit numeric login code (`100000`..`999999`). */
export const randomOtpCode = (): string => {
  const buf = crypto.getRandomValues(new Uint32Array(1))
  const value = (buf[0] ?? 0) % 900_000
  return String(100_000 + value)
}

export const cookieOf = (request: Request, name: string): string | undefined => {
  const raw = request.headers.get('cookie')
  if (raw === null) return undefined
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    const key = part.slice(0, eq).trim()
    if (key === name) return part.slice(eq + 1).trim()
  }
  return undefined
}

export const cookieHeader = (name: string, value: string, maxAgeSeconds: number, url: URL): string => {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ]
  if (url.protocol === 'https:') parts.push('Secure')
  return parts.join('; ')
}

/** Only same-origin relative paths are allowed as post-login redirects. */
export const safeNext = (raw: string | null | undefined): string => {
  const value = (raw ?? '').trim()
  if (value === '' || !value.startsWith('/') || value.startsWith('//')) return '/'
  return value
}

export const teamEmailsOf = (env: AuthEnv): ReadonlyArray<string> =>
  Option.getOrElse(decodeTeamEmails(env.TEAM_EMAILS ?? '[]'), (): ReadonlyArray<string> => []).map((email) =>
    email.trim().toLowerCase(),
  )

export const sessionSecondsOf = (env: AuthEnv): number => {
  const days = Number(env.SESSION_DAYS ?? '30')
  return Number.isFinite(days) && days > 0 ? Math.floor(days * 86_400) : 30 * 86_400
}

export const signCookieValue = async (env: AuthEnv, payload: unknown): Promise<string | undefined> => {
  const key = await hmacKey(env)
  if (key === undefined) return undefined
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)))
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return `${body}.${toBase64Url(new Uint8Array(sig))}`
}

const verifyCookieValue = async (env: AuthEnv, token: string): Promise<string | undefined> => {
  const key = await hmacKey(env)
  if (key === undefined) return undefined
  const parts = token.split('.')
  if (parts.length !== 2) return undefined
  const [body = '', sigText = ''] = parts
  const sig = fromBase64Url(sigText)
  if (sig === undefined) return undefined
  const ok = await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(body))
  if (!ok) return undefined
  const decoded = fromBase64Url(body)
  return decoded === undefined ? undefined : new TextDecoder().decode(decoded)
}

export const teamSessionEmail = async (
  request: Request,
  env: AuthEnv,
  nowSeconds: number,
): Promise<Option.Option<string>> => {
  const token = cookieOf(request, teamCookieName)
  if (token === undefined) return Option.none()
  const raw = await verifyCookieValue(env, token)
  if (raw === undefined) return Option.none()
  const parsed = decodeTeamPayload(raw)
  if (Option.isNone(parsed) || parsed.value.exp <= nowSeconds) return Option.none()
  const email = parsed.value.email.trim().toLowerCase()
  const allowed = teamEmailsOf(env)
  if (allowed.length > 0 && !allowed.includes(email)) return Option.none()
  return Option.some(email)
}

export const partnerSessionOf = async (
  request: Request,
  env: AuthEnv,
  slug: string,
  version: number,
  nowSeconds: number,
): Promise<Option.Option<{ readonly name: string }>> => {
  const token = cookieOf(request, partnerCookieName(slug))
  if (token === undefined) return Option.none()
  const raw = await verifyCookieValue(env, token)
  if (raw === undefined) return Option.none()
  const parsed = decodePartnerPayload(raw)
  if (Option.isNone(parsed)) return Option.none()
  const data = parsed.value
  if (data.slug !== slug || data.ver !== version || data.exp <= nowSeconds) return Option.none()
  return Option.some({ name: data.name })
}
