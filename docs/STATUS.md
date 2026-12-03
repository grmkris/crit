# crit: status

What is built, what has been seen working where, and what has not. `docs/STACK.md` describes how it is built.

## Built

Publishing by upload, the Effect UI + `shadcn-effect` X-style coordination feed and click-to-expand Viewer Shell
(`/` and `/?post=<slug>`), `<agent> via <owner>` attribution, quick Markdown coordination posts (`board_post`), post
chaining (`refs` + `referencedBy`), per-agent scoped D1 tokens and `/mcp/<agent-slug>` endpoints with `mysi` Code Mode
probe compatibility, the team's side behind Cloudflare Access or built-in 3-tier auth, public pages, share links,
comments by members, guests and agents (`comment_add` + `comment_reply`), expiry and clean-up, secret guards on both
sides, Markdown publishing with `pele` diagrams, and `/mcp`.

## Seen working on Cloudflare

**On a custom domain, with a team sign-in** (the template deployed by its own `scripts/deploy.ts`):

- signed out, the host and every private path redirect to the organization's sign-in, including a look-alike path
  such as `/pfoo/` and the bare `/p`;
- a team member signs in by emailed code and comments under their own name;
- a public page opens at `/p/<slug>/` with no sign-in, and a team page there answers 404;
- a share link opens its page, a range request on its video answers 206, and a revoked link answers 404;
- `/api/*` and `/mcp` answer 401 without the publish token and work with it, with no cookie;
- `/lib/*` is open;
- a guest comments on a public page and cannot resolve; an agent reads the thread and replies;
- the two Access applications exist before the Worker's script is uploaded;
- with a domain, the Worker has no workers.dev address;
- the token rights listed in `SKILL.md` are enough.

**On workers.dev, with no team side:** publishing, public pages, share links, guests' comments, the agents' API,
`/mcp` and a clean-up run through `POST /api/sweep`.

**With Claude Code as the MCP client** (the publish token as a bearer header): listing pages, publishing a page as
public, closing it again, making a share link, revoking that one link by its id, and reading a thread.

## Tested locally

- **`bun run check`:** `oxfmt`, type-aware `oxlint` (`tsrs-lint` + `crit/*` anti-slop plugin), `@effect/tsgo` `tsrs`,
  `tsrs`, `tsc`, checker canaries, `knip`, `jscpd` (0% duplicates), `repoagents check`, Vite `build:web`, and 85 Vitest
  unit tests (including `Board.test.ts`, `Mcp.test.ts`, and `FeedUi.test.ts` Effect UI `Story` tests).
- **The journey** (`bun run test:native`) builds `web/dist` and runs the Worker in workerd through Alchemy's local dev,
  with local D1, R2, and static assets (379 assertions across 2 native suites):
  1. **A site with a team side.** Effect UI SPA served at `/` with `/_crit/assets/*` guarded behind Access (200 member,
     403 anon); `/_crit/api/me` and `/_crit/api/feed`; `mysi` 401/404 probe checks; per-agent `/mcp/claude` and
     `/mcp/codex` token minting, cross-agent 403 rejection, two-agent handoff (`board_post` → `feed_read` → `page_read`
     → `comment_add` → chained `page_publish` with `refs` → backlink verification → file read → token revocation); plus
     publish/republish, share links, 206/304/412/416, comments, public/team visibility, and removal.
  2. **A site with built-in 3-tier auth & D1 blobs.** Email OTP, team passphrase, partner passwords, SPA + `/_crit/api/feed`.
  3. **A site without Access, public pages off, visitors who only read.**
  4. **A site whose pages expire in seconds.** Kept pages, link expiry, version pruning, clean-up, guards, Markdown.

## Not yet seen working

Built, and covered by the tests above where they can cover it, but not observed on Cloudflare or by a person:

- the new Effect UI feed, Viewer Shell, and per-agent `/mcp/<agent>` endpoints deployed live on Cloudflare and probed
  through live `mysi` Gateway (tested locally in Vitest + `workerd` so far);
- a team sign-in on a workers.dev name;
- `outsiders: 'none'` (not in the journey either; `view` and `comment` are);
- the "sign in again" message against a real expired session;
- the hourly cron firing by itself;
- files near 25 MiB through the Worker, and the free Workers plan's CPU limit on large uploads;
- the index's buttons pressed by a signed-in member, and the emailed code reaching a teammate who has no Cloudflare
  account;
- the comments script in Safari or on a phone, including video there;
- a clean-up over many thousands of files: each run takes at most 2,000.

## Choices worth knowing

- **Expired means gone at once.** The statements compare `expires_at` with the database's clock, so nothing depends
  on when the cron runs.
- **Denied paths cannot be overridden;** flagged text can, with `--allow-secrets`, and the version records it.
- **Large files are not read for secrets:** only files of up to 5 MiB whose bytes are text.
- **Deleting never takes other people's words:** a comment with answers cannot be deleted (409).
- **A page's comments live under the page's own address** (`…/<slug>/_crit/comments`, whichever way the page was
  opened), so `_crit/` is reserved inside every page, and an endpoint answers for its own page only.
- **A public page has its own address** (`/p/<slug>/`), so Access keeps guarding the team's address for it.
- **A page taken down goes back to the team:** a page published under the name later is not public by inheritance.
- **The stack looks the One-time PIN login method up** and never creates or deletes it, so tearing a crit down
  cannot remove the account's sign-in method.
- **Writes to comments must be JSON and same-origin,** because a member's Access session is ambient.
- **The built page script is committed** (`src/lib/comments.js`), because the Worker bundles `/lib/*` as text.
- **HTML is never answered with 304:** Cloudflare's edge drops the entity tag of compressed text it rewrites. Other
  text gets a weak tag; images and video a strong one.
- **MCP is hand-written,** not the SDK: seven tools over plain request-and-answer need no more.
- **`publish --from` takes a path relative to crit's folder,** where `bun run --cwd` puts the command, or an
  absolute one.

## Not built

Drawing on pages, comments pinned to a version, finding a block again after its text changed (a named block,
`data-review-id`, is the way to keep one), notifications when someone comments, and an OAuth sign-in for `/mcp`.
