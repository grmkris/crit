/** The bindings the Worker gets from stack.ts. */
export interface Env {
  readonly DB: D1Database
  /** Optional R2 bucket; when omitted (`storage: 'd1'`), Blobs.ts stores 512 KiB chunks in D1 `blob_chunks`. */
  readonly BLOBS?: R2Bucket
  /** Static Effect UI SPA bundle (`web/dist`), served on `/` and `/_crit/assets/*` behind team auth. */
  readonly ASSETS?: Fetcher
  readonly TITLE: string
  readonly LEAD: string
  /** What a visitor (by a share link, or on a public page) may do: `none`, `view` or `comment`. */
  readonly OUTSIDERS: string
  /** `on` when pages may be made public; anything else and no page is served at `/p/…`, whatever its row says. */
  readonly PUBLIC_PAGES?: string
  /**
   * The team side, present only when the site has Cloudflare Access: the audience tag of the Access application on
   * the host, and the Zero Trust organization that signs its tokens (`https://<team>.cloudflareaccess.com`). Without
   * them there is no team side, and every private address answers "not here".
   */
  readonly ACCESS_AUD?: string
  readonly ACCESS_TEAM?: string
  /** Tests only: the keys to check tokens against, as a JWKS, in place of the organization's (stack.ts refuses it in a deploy). */
  readonly ACCESS_JWKS?: string
  /** Display names by the email Access admitted, as JSON (`{ "a@b.c": "Ana" }`). */
  readonly NAMES?: string
  /** Days until a page that is not kept takes itself down; absent or `0` is never. */
  readonly EXPIRY_DAYS?: string
  /** Days a new share link works when the caller names none; absent or `0` is until revoked. */
  readonly LINK_DAYS?: string
  /** Hours an unused file is left alone by the clean-up, so a publish in flight never loses it. Default 24. */
  readonly BLOB_GRACE_HOURS?: string
  /** The secret the agents' API and `/mcp` accept as a bearer token. */
  readonly PUBLISH_TOKEN?: string
  /** Set to `builtin` when the Worker runs its own 3-tier session auth instead of Cloudflare Zero Trust Access. */
  readonly AUTH_MODE?: string
  /** JSON array of lowercase team emails allowed to sign in under `AUTH_MODE=builtin`. */
  readonly TEAM_EMAILS?: string
  /** Optional shared team passphrase for `AUTH_MODE=builtin`. */
  readonly TEAM_PASSWORD?: string
  /** Optional dedicated HMAC key for signing session cookies (falls back to PUBLISH_TOKEN). */
  readonly SESSION_SECRET?: string
  /** Session cookie lifetime in days under `AUTH_MODE=builtin`. Default 30. */
  readonly SESSION_DAYS?: string
  /** Cloudflare Email Sending binding used to deliver 6-digit login codes. */
  readonly AUTH_EMAIL?: SendEmail
  /** Verified sender address for 6-digit login codes (e.g. `noreply@poblo.eu`). */
  readonly AUTH_EMAIL_FROM?: string
}

/** Whether this site uses Cloudflare Zero Trust Access. */
const hasCloudflareAccess = (env: Env): boolean => (env.ACCESS_AUD ?? '') !== '' && (env.ACCESS_TEAM ?? '') !== ''

/** Whether this site uses crit's built-in 3-tier cookie auth. */
export const hasBuiltinAuth = (env: Env): boolean => env.AUTH_MODE === 'builtin'

/** Whether 6-digit email OTP sign-in is configured. */
export const hasEmailOtp = (env: Env): boolean =>
  hasBuiltinAuth(env) && env.AUTH_EMAIL !== undefined && (env.AUTH_EMAIL_FROM ?? '') !== ''

/** Whether team password sign-in is configured. */
export const hasTeamPassword = (env: Env): boolean => hasBuiltinAuth(env) && (env.TEAM_PASSWORD ?? '') !== ''

/** Whether this site has a team side: either Cloudflare Access or built-in auth. */
export const hasTeam = (env: Env): boolean => hasCloudflareAccess(env) || hasBuiltinAuth(env)
