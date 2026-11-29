import { Option } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  type AuthEnv,
  cookieHeader,
  cookieOf,
  hashPassword,
  partnerCookieName,
  partnerSessionOf,
  randomOtpCode,
  safeNext,
  secretEqual,
  signCookieValue,
  teamCookieName,
  teamSessionEmail,
} from '../src/BuiltinAuth.ts'

const fakeEnv = (over: Partial<AuthEnv> = {}): AuthEnv => ({
  TEAM_EMAILS: JSON.stringify(['mira@example.com']),
  SESSION_SECRET: 'super-secret-session-signing-key-32chars',
  PUBLISH_TOKEN: 'publish-token-fallback-key-32chars',
  SESSION_DAYS: '30',
  ...over,
})

describe('BuiltinAuth', () => {
  it('signs and verifies team cookies and rejects tampering, expiry, or unlisted emails', async () => {
    const env = fakeEnv()
    const now = 1_700_000_000
    const token = await signCookieValue(env, { email: 'mira@example.com', exp: now + 3600 })
    expect(token).toBeDefined()

    const req = new Request('https://team.example.com/', { headers: { cookie: `${teamCookieName}=${token}` } })
    expect(Option.getOrUndefined(await teamSessionEmail(req, env, now))).toBe('mira@example.com')

    // Expired
    expect(Option.isNone(await teamSessionEmail(req, env, now + 4000))).toBe(true)

    // Tampered signature
    const tampered = new Request('https://team.example.com/', { headers: { cookie: `${teamCookieName}=${token}x` } })
    expect(Option.isNone(await teamSessionEmail(tampered, env, now))).toBe(true)

    // Email not on allowlist
    const stranger = await signCookieValue(env, { email: 'eve@example.com', exp: now + 3600 })
    const strangerReq = new Request('https://team.example.com/', {
      headers: { cookie: `${teamCookieName}=${stranger}` },
    })
    expect(Option.isNone(await teamSessionEmail(strangerReq, env, now))).toBe(true)
  })

  it('strictly scopes partner cookies to one slug and password version', async () => {
    const env = fakeEnv()
    const now = 1_700_000_000
    const token = await signCookieValue(env, { slug: 'partner-brief', ver: 2, name: 'Alan', exp: now + 3600 })
    const req = new Request('https://team.example.com/partner-brief/', {
      headers: { cookie: `${partnerCookieName('partner-brief')}=${token}` },
    })

    expect(Option.getOrUndefined(await partnerSessionOf(req, env, 'partner-brief', 2, now))).toEqual({ name: 'Alan' })
    // Rotated password version immediately invalidates old cookie
    expect(Option.isNone(await partnerSessionOf(req, env, 'partner-brief', 3, now))).toBe(true)
    // Cookie for page A cannot open page B even if copied into page B cookie slot
    const copiedReq = new Request('https://team.example.com/other/', {
      headers: { cookie: `${partnerCookieName('other')}=${token}` },
    })
    expect(Option.isNone(await partnerSessionOf(copiedReq, env, 'other', 2, now))).toBe(true)
  })

  it('sanitizes redirect paths and hashes secrets safely', async () => {
    expect(safeNext('/poblo-studio/?tab=1')).toBe('/poblo-studio/?tab=1')
    expect(safeNext('//evil.com')).toBe('/')
    expect(safeNext('https://evil.com')).toBe('/')
    expect(safeNext('')).toBe('/')

    const h1 = await hashPassword('salt-a', 'poblo123')
    const h2 = await hashPassword('salt-b', 'poblo123')
    expect(h1).not.toBe(h2)
    expect(await secretEqual(h1, h1)).toBe(true)
    expect(await secretEqual(h1, h2)).toBe(false)

    const code = randomOtpCode()
    expect(code).toMatch(/^\d{6}$/u)

    const hdr = cookieHeader('crit_session', 'abc', 3600, new URL('https://team.poblo.eu/'))
    expect(hdr).toContain('HttpOnly')
    expect(hdr).toContain('Secure')
    expect(hdr).toContain('SameSite=Lax')
    expect(
      cookieOf(
        new Request('https://team.poblo.eu/', { headers: { cookie: 'a=1; crit_session=abc; b=2' } }),
        'crit_session',
      ),
    ).toBe('abc')
  })
})
