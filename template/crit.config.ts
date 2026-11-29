/**
 * Everything that differs from one project's crit to the next. Fill in every value before the first deploy (SKILL.md
 * walks through it); nothing else in this folder names a project. No secrets belong here: the Worker bundles this file.
 */
export interface SiteConfig {
  /** Names the stack, the Worker, the database (`<name>-db`) and the bucket (`<name>-blobs`). Never change it after a deploy. */
  readonly name: string
  /** The index page's heading and the line under it. */
  readonly title: string
  readonly lead: string
  /** The Cloudflare account everything is deployed to. `scripts/cloud.ts` refuses credentials for any other. */
  readonly account: string
  /**
   * The project's zone and crit's one host in it, one level below the zone (`team.example.com`). Leave undefined to
   * run on workers.dev.
   */
  readonly domain: { readonly zone: string; readonly host: string } | undefined
  /**
   * Who opens the team side (the index and every page, at `/` and `/<slug>/`).
   * - `builtin`: built-in 3-tier cookie auth inside the Worker — zero Cloudflare Zero Trust setup needed!
   *   Tier 1 (team): 6-digit email OTP (when `emailFrom` is set) and/or `CRIT_TEAM_PASSWORD` from `publishEnv`.
   *   Tier 2 (partner): per-page password at `/<slug>/` via `bun run password <slug> <pass>` or the index UI.
   *   Tier 3 (public): `/p/<slug>/` when `publicPages` is on.
   * - `cloudflare`: Cloudflare Access admits these emails by a code sent to them; nobody needs a Cloudflare account.
   *   `team` is the account's Zero Trust organization, `https://<team name>.cloudflareaccess.com`. On workers.dev,
   *   `emails` may be empty when `CRIT_TEAM` in the publish-env file lists the team instead (team.ts), for a project
   *   that keeps people's addresses out of its repository. `workersDevSubdomain` must name the account's workers.dev subdomain (the `acme` of `acme.workers.dev`).
   * - `none`: there is no team side. Pages open only as public pages or by share links.
   */
  readonly access:
    | {
        readonly kind: 'cloudflare'
        readonly team: string
        readonly emails: ReadonlyArray<string>
        readonly sessionDuration: string
        readonly workersDevSubdomain?: string
      }
    | {
        readonly kind: 'builtin'
        readonly emails: ReadonlyArray<string>
        readonly sessionDays: number
        /** Verified Cloudflare Email Sending address for 6-digit login codes (e.g. `noreply@example.com`). */
        readonly emailFrom?: string
      }
    | { readonly kind: 'none' }
  /** Where page blobs live: `r2` (default) or `d1` (chunked D1 rows, zero R2 needed on fresh free accounts). */
  readonly storage?: 'r2' | 'd1'
  /**
   * Whether a page may be made public: open to anyone, without signing in, at `/p/<slug>/`. Off, every request to
   * open a page is refused and no page is served there. A page is the team's until someone opens it.
   */
  readonly publicPages: boolean
  /**
   * What a visitor may do, on a public page or by a share link.
   * - `none`: read public pages; no share links at all, and visitors neither see nor write comments.
   * - `view`: also read the comment threads.
   * - `comment`: also comment, after typing a name.
   */
  readonly outsiders: 'none' | 'view' | 'comment'
  /**
   * Days until a page takes itself down, counted from its last publish; `0` is never. `bun run keep <slug>` exempts
   * a page.
   */
  readonly expiryDays: number
  /** Days a new share link works unless `share --days` says otherwise; `0` is until it is revoked. */
  readonly linkDays: number
  /** Names shown for the team, by the email Access admitted; anyone else is shown by email. `CRIT_TEAM` adds names too. */
  readonly names: Readonly<Record<string, string>>
  /**
   * Mode-600 files outside Git. A relative path is taken from this folder, whose `.gitignore` keeps `.local` out (in
   * a worktree, the main checkout's copy is used); `~/…` and absolute paths work too.
   * `credentials`: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID for `account`; only `deploy` reads it.
   * `publishEnv`: CRIT_URL (crit's address) and CRIT_PUBLISH_TOKEN; every script reads it. `deploy` also takes
   * CRIT_TEAM from it (`email=Name,email=Name`).
   */
  readonly credentials: string
  readonly publishEnv: string
}

export const site: SiteConfig = {
  name: 'example-crit',
  title: 'Example team',
  lead: 'Our working pages: research, spikes, plans and reviews.',
  account: '00000000000000000000000000000000',
  domain: undefined,
  access: { kind: 'none' },
  publicPages: false,
  outsiders: 'view',
  expiryDays: 0,
  linkDays: 30,
  names: {},
  credentials: '.local/cloud.env',
  publishEnv: '.local/crit.env',
}
