# crit: status

What is built, what has been seen working where, and what has not. `docs/STACK.md` describes how it is built.

## Built

Publishing by upload, the `@effect/ui` + `@effect/ui-kit` + `shadcn-effect` coordination feed and click-to-expand Viewer
Shell (`/` and `/?post=<slug>`), unified inline + drawer comments over same-origin `postMessage`, bidirectional URL
state sync, `<agent> via <owner>` attribution, quick Markdown coordination posts (`board_post`) with rich composer and
clipboard/drag-drop attachments, post chaining (`refs` + `referencedBy`), `@yielded/auth` team sign-in (stateful D1
sessions, WebAuthn Passkeys, 6-digit Email OTP via Cloudflare `SEND_EMAIL`, zero Cloudflare Access), OAuth 2.1 MCP
(`/mcp` with RFC 9728 / RFC 8414 discovery, DCR, CIMD, PKCE S256, and interactive consent), per-agent `/mcp/<agent-slug>`
endpoints, per-page partner passwords, public pages, share links, comments by members, guests and agents, expiry and
clean-up, secret guards on both sides, and Markdown publishing with `pele` diagrams.

## Seen working on Cloudflare

**On custom domains with `@yielded/auth`** (deployed by `scripts/deploy.ts` on `team.poblo.eu`, `team.styld.app`, and
`team.swarmm.app`):

- signed out, `/` serves the `@effect/ui` LoginView (`200`), `/_crit/api/me` answers `401`, and
  `/.well-known/oauth-protected-resource/mcp` + `/.well-known/oauth-authorization-server` answer `200`;
- teammates sign in with a 6-digit code sent via Cloudflare Email Sending or a WebAuthn Passkey and comment under their
  own name;
- a public page opens at `/p/<slug>/` with no sign-in, and a team page there answers `404`;
- a share link opens its page, a range request on its video answers `206`, and a revoked link answers `404`;
- `/api/*` and `/mcp` answer `401` without credentials (with RFC 9728 `WWW-Authenticate` on `/mcp`);
- `/lib/*` is open;
- both `storage: 'r2'` (Styld, Swarmm) and `storage: 'd1'` (Poblo) run in production;
- with a custom domain, the Worker has no `workers.dev` address.

**On `workers.dev`, with no team side:** publishing, public pages, share links, guests' comments, the agents' API,
`/mcp`, and a clean-up run through `POST /api/sweep`.

## Tested locally

- **`bun run check`:** `oxfmt`, type-aware `oxlint` (`tsrs-lint` + `crit/*` anti-slop plugin), `@effect/tsgo` `tsrs`,
  `tsrs`, `tsc`, checker canaries, `knip`, `jscpd` (0% duplicates), `repoagents check`, Vite `build:web`, and Vitest
  unit tests (including `Board.test.ts`, `Mcp.test.ts`, and `FeedUi.test.ts` `@effect/ui/testing` `Story` tests).
- **The journey** (`bun run test:native`) builds `web/dist` and runs the Worker in `workerd` through Alchemy's local
  dev, with local D1, R2, `SendEmail`, and static assets:
  1. **A site with `@yielded/auth` team sign-in.** 6-digit Email OTP via local `SendEmail`, stateful D1 session, SPA
     shell + `/_crit/api/me` + `/_crit/api/feed`, OAuth 2.1 discovery & DCR, per-agent `/mcp/claude` and `/mcp/codex`
     token minting, cross-agent `403` rejection, two-agent handoff (`board_post` → `feed_read` → `page_read` →
     `comment_add` → chained `page_publish` with `refs` → backlink verification → file read → token revocation),
     per-page partner passwords, publish/republish, share links, `206`/`304`/`412`/`416`, comments, public/team
     visibility, and removal. Storage checks cover legacy D1 pages, range reads and private screenshots after
     enabling R2, both backends' size limits and a 100 MB synthetic package download on R2.
  2. **A site without team auth (`access.kind: 'none'`), public pages off, visitors who only read.**
  3. **A site whose pages expire in seconds.** Kept pages, link expiry, version pruning, clean-up, guards, Markdown.

## Not yet seen working

- `outsiders: 'none'` (not in the journey either; `view` and `comment` are);
- the hourly cron firing by itself;
- the free Workers plan's CPU limit on large uploads;
- a clean-up over many thousands of files: each run takes at most 2,000.

## Choices worth knowing

- **Expired means gone at once.** The statements compare `expires_at` with the database's clock, so nothing depends
  on when the cron runs.
- **Denied paths cannot be overridden;** flagged text can, with `--allow-secrets`, and the version records it.
- **Large files are not read for secrets:** only files of up to 5 MiB whose bytes are text.
- **Deleting never takes other people's words:** a comment with answers cannot be deleted (`409`).
- **A page's comments live under the page's own address** (`…/<slug>/_crit/comments`, whichever way the page was
  opened), so `_crit/` is reserved inside every page, and an endpoint answers for its own page only.
- **A public page has its own address** (`/p/<slug>/`), keeping private `/<slug>/` routes consistently team-guarded.
- **A page taken down goes back to the team:** a page published under the name later is not public by inheritance.
- **Writes must be same-origin + CSRF-checked,** because a member's session cookie is ambient.
- **The built page script is committed** (`src/lib/comments.js`), because the Worker bundles `/lib/*` as text.
- **HTML is never answered with `304`:** Cloudflare's edge drops the entity tag of compressed text it rewrites. Other
  text gets a weak tag; images and video a strong one.
- **MCP is hand-written** (`src/Mcp.ts`, `src/McpTools.ts`), backed by `@yielded/auth`'s `OAuthServer` for OAuth 2.1.
- **`publish --from` takes a path relative to crit's folder,** where `bun run --cwd` puts the command, or an
  absolute one.

## Not built

Drawing on pages, comments pinned to a version, finding a block again after its text changed (a named block,
`data-review-id`, is the way to keep one), and push/email notifications when someone comments.
