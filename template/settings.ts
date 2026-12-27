/**
 * The format of `crit.config.ts`: everything that differs from one project's crit to the next. No secrets belong in it:
 * the Worker carries these values.
 */
import { Schema } from 'effect'

export const SiteConfig = Schema.Struct({
  /** Names the stack, the Worker, the database (`<name>-db`) and the optional bucket (`<name>-blobs`). Never change it after a deploy. */
  name: Schema.String,
  /** The board's title and short description. */
  title: Schema.String,
  lead: Schema.String,
  /** The Cloudflare account everything is deployed to. `scripts/cloud.ts` refuses credentials for any other. */
  account: Schema.String,
  /**
   * The project's zone and crit's one host in it, one level below the zone (`team.example.com`). Leave undefined to
   * run on workers.dev.
   */
  domain: Schema.UndefinedOr(Schema.Struct({ zone: Schema.String, host: Schema.String })),
  /**
   * Who opens the team side (the board and every private page, at `/` and `/<slug>/`):
   * - `yielded`: `@yielded/auth` stateful D1 sessions + 6-digit email sign-in codes via Cloudflare
   *   Email Sending (zero Cloudflare Access / Zero Trust setup). `emails` merges with `CRIT_TEAM` from `publishEnv`.
   * - `none`: there is no team side. Pages open only as public pages or by share links.
   */
  access: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal('yielded'),
      emails: Schema.Array(Schema.String),
      sessionDays: Schema.Number,
      /** Verified Cloudflare Email Sending address for 6-digit login codes (e.g. `noreply@example.com`). */
      emailFrom: Schema.String,
    }),
    Schema.Struct({ kind: Schema.Literal('none') }),
  ]),
  /** Where page blobs live: `r2` (default) or `d1` (chunked D1 rows, zero R2 needed on fresh free accounts). */
  storage: Schema.optionalKey(Schema.Literals(['r2', 'd1'])),
  /**
   * Whether a page may be made public: open to anyone, without signing in, at `/p/<slug>/`. Off, every request to
   * open a page is refused and no page is served there. A page is the team's until someone opens it.
   */
  publicPages: Schema.Boolean,
  /**
   * What a visitor may do, on a public page or by a share link.
   * - `none`: read public pages; no share links at all, and visitors neither see nor write comments.
   * - `view`: also read the comment threads.
   * - `comment`: also comment, after typing a name.
   */
  outsiders: Schema.Literals(['none', 'view', 'comment']),
  /**
   * Days until a page takes itself down, counted from its last publish; `0` is never. `bun run keep <slug>` exempts
   * a page.
   */
  expiryDays: Schema.Number,
  /** Days a new share link works unless `share --days` says otherwise; `0` is until it is revoked. */
  linkDays: Schema.Number,
  /** Names shown for the team, by email; anyone else is shown by email. `CRIT_TEAM` adds names too. */
  names: Schema.Record(Schema.String, Schema.String),
  /**
   * Mode-600 files outside Git. A relative path is taken from the folder that holds `crit.config.ts`; keep `.local` out
   * of Git there (in a worktree, the main checkout's copy is used). `~/…` and absolute paths work too.
   * `credentials`: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID for `account`; only `deploy` reads it.
   * `publishEnv`: CRIT_URL, CRIT_PUBLISH_TOKEN, optional CRIT_SESSION_SECRET, and CRIT_TEAM (`email=Name,email=Name`).
   */
  credentials: Schema.String,
  publishEnv: Schema.String,
})
export type SiteConfig = typeof SiteConfig.Type
