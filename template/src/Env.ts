/** The bindings the Worker gets from stack.ts. */
export interface Env {
  readonly DB: D1Database
  /** Optional R2 bucket; when omitted (`storage: 'd1'`), Blobs.ts stores 512 KiB chunks in D1 `blob_chunks`. */
  readonly BLOBS?: R2Bucket
  /** Static `@effect/ui` SPA bundle (`web/dist`), served on `/` and `/_crit/assets/*`. */
  readonly ASSETS?: Fetcher
  /** Built `web/dist/index.html` fallback used when local workerd dev omits the `ASSETS` binding under `props.source`. */
  readonly SPA_INDEX_HTML?: string
  readonly TITLE: string
  readonly LEAD: string
  /** What a visitor (by a share link, or on a public page) may do: `none`, `view` or `comment`. */
  readonly OUTSIDERS: string
  /** `on` when pages may be made public; anything else and no page is served at `/p/…`, whatever its row says. */
  readonly PUBLIC_PAGES?: string
  /** Display names by team email, as JSON (`{ "a@b.c": "Ana" }`). */
  readonly NAMES?: string
  /** Days until a page that is not kept takes itself down; absent or `0` is never. */
  readonly EXPIRY_DAYS?: string
  /** Days a new share link works when the caller names none; absent or `0` is until revoked. */
  readonly LINK_DAYS?: string
  /** Hours an unused file is left alone by the clean-up, so a publish in flight never loses it. Default 24. */
  readonly BLOB_GRACE_HOURS?: string
  /** The secret the agents' API and CLI accept as a bearer token. */
  readonly PUBLISH_TOKEN?: string
  /** Set to `yielded` when the Worker runs `@yielded/auth` (Email OTP + stateful sessions + OAuth 2.1 MCP). */
  readonly AUTH_MODE?: string
  /** JSON array of lowercase team emails allowed to sign in. */
  readonly TEAM_EMAILS?: string
  /** Secret used for `@yielded/auth` request bindings, OAuth signing, and partner cookies (falls back to PUBLISH_TOKEN). */
  readonly SESSION_SECRET?: string
  /** Session cookie lifetime in days. Default 30. */
  readonly SESSION_DAYS?: string
  /** Cloudflare Email Sending binding used to deliver 6-digit sign-in codes. */
  readonly SEND_EMAIL?: SendEmail
  /** Verified sender address for 6-digit login codes (e.g. `noreply@poblo.eu`). */
  readonly AUTH_EMAIL_FROM?: string
}

/** Whether this site has a team side (`@yielded/auth` Email OTP + stateful sessions). */
export const hasTeam = (env: Env): boolean => env.AUTH_MODE === 'yielded'

/** Resolved session secret for `@yielded/auth`, OAuth signing, and partner cookies. */
export const sessionSecretOf = (env: Env): string => env.SESSION_SECRET || env.PUBLISH_TOKEN || ''

/** Session lifetime in days (clamped to 1..365). */
export const sessionDaysOf = (env: Env): number => {
  const parsed = Number(env.SESSION_DAYS ?? '30')
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 365 ? Math.floor(parsed) : 30
}

/** Parses `TEAM_EMAILS` JSON array into lowercase deduplicated email addresses. */
export const teamEmailsOf = (env: Env): ReadonlyArray<string> => {
  const raw = env.TEAM_EMAILS ?? ''
  if (raw === '') return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: Array<string> = []
    for (const item of parsed) {
      if (typeof item !== 'string') continue
      const lower = item.trim().toLowerCase()
      if (lower !== '' && !out.includes(lower)) out.push(lower)
    }
    return out
  } catch {
    return []
  }
}
