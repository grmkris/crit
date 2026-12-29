# crit: the stack

How crit is built. crit is a recipe: a project copies `template/` (as `apps/crit`) and owns the code from then on.

## One Worker, one address

`template/stack.ts` deploys `template/src/Worker.ts` once. Everything is on one address and routed by path. The
deploy's own state lives in a second, tiny Worker on the account, `<name>-state` (`template/alchemy.run.ts`).

| Path | Who | Guard |
| --- | --- | --- |
| `/`, `/<slug>/`, `/login/mcp`, `/_crit/assets/*` | `@effect/ui` SPA shell, unified Viewer Shell, & LoginView (`Passkey` + 6-digit Email OTP) | Public shell on `/`; `/<slug>/` guarded by `@yielded/auth` D1 session (or partner password gate) |
| `/_crit/raw/<slug>/…` & `/<slug>/<asset>` | Raw iframe pages and page assets | `@yielded/auth` stateful D1 session (or page-scoped partner password cookie on `/<slug>/…`) |
| `/api/auth/*` | `@yielded/auth` Passkey, 6-digit Email OTP, and logout endpoints (`src/Auth.ts`) | CSRF header + same-origin + allowlisted team email |
| `/.well-known/oauth-*`, `/oauth/mcp/*` | `@yielded/auth` OAuth 2.1 Authorization Server for MCP (`src/OAuth.ts`) | RFC 9728 / RFC 8414 / RFC 7591 DCR + CIMD + PKCE S256 + consent |
| `/_crit/api/*` | Team JSON API for feed, Viewer Shell, OAuth grants, and agent tokens (`src/TeamApi.ts`) | Verified `@yielded/auth` D1 session, plus same-origin check on writes |
| `/<slug>/_crit/comments` | Members' comments | The same |
| `/_crit/pages/<slug>/…` | Plain-form controls (`src/Team.ts`) | The same, and the request must come from this origin |
| `/p/<slug>/…` | Anyone: public pages, and their comments at `…/_crit/comments` | The page is `public`, and the site allows public pages |
| `/s/<token>/<slug>/…` | Anyone with the link, and the page's comments under it | The link's token |
| `/api/*`, `/mcp`, `/mcp/<agent>` | Agents (`Api.ts`, `Mcp.ts`, `AgentAuth.ts`) | OAuth 2.1 Bearer token, per-agent scoped D1 token, or `PUBLISH_TOKEN` |
| `/lib/*` | Everyone | None |

### `@yielded/auth` Team Sign-In (Zero Cloudflare Access)

crit uses the exact same authentication stack as Postbox (`@yielded/auth` + Drizzle D1 persistence +
`@yielded/auth-simplewebauthn`), with **no Cloudflare Access** anywhere in the stack:

- **Stateful D1 sessions:** signed + persisted in `crit_auth_sessions` (`0009_yielded_auth.sql`), issued as
  `__Host-crit-session` on HTTPS (`crit-session` on local HTTP), `HttpOnly`, `SameSite=Lax`.
- **6-digit Email OTP:** sent via Cloudflare's native `SEND_EMAIL` binding (`Cloudflare.Email.SendEmail`) to allowlisted
  team emails (`access.emails` + `CRIT_TEAM`).
- **WebAuthn Passkeys:** enrolled and managed inside the Settings / MCP modal and usable on the in-SPA `LoginView`.
- **OAuth 2.1 MCP (`/mcp`):** zero-secret connect for Claude Code, Codex, Cursor, and `mysi` via RFC 9728 / RFC 8414
  discovery, RFC 7591 DCR, CIMD, PKCE S256, and an interactive consent page choosing scopes (`crit:read`, `crit:post`,
  `crit:comment`, `crit:admin`) and agent name.
- **Per-agent `/mcp/<agent-slug>` Bearer tokens:** still supported alongside OAuth 2.1 for headless/gateway agents.
- **Per-page partner passwords:** `PartnerAuth.ts` protects individual `/<slug>/` pages with a PBKDF2-hashed password
  cookie without requiring a team login.

### Modes

- **Team board (`access.kind: 'yielded'`):** full `@yielded/auth` Passkeys + Email OTP + OAuth 2.1 MCP + team feed.
- **No team side (`access.kind: 'none'`):** no sign-in or team routes; every private path is 404. Pages open as public
  pages or by share links.

### Visibility

- `pages.visibility` is `team` (the default) or `public`, with who changed it and when (`0004_visibility.sql`).
- `publicPages` in the config (off by default) becomes the `PUBLIC_PAGES` binding. Off, a request to open a page is
  refused (422 `public_pages_off`) and nothing is served under `/p/`, whatever a row says.
- **Who opens a page:** an agent (`publish --public`, `visibility <slug> public`, `POST /api/pages/<slug>/visibility`,
  the MCP tools), or a signed-in member with a button on the index.
- A publish that names no visibility keeps the page as it is. A page taken down goes back to `team`, so a page
  published under the name later is never public by inheritance.
- **`outsiders`** says what a visitor does on a public page or by a share link: `none` (read public pages; no share
  links; sees and writes no comments), `view` (also reads threads), `comment` (also comments as a named guest).
  `view` and `comment` are covered by the journey and have run on Cloudflare; `none` has neither yet.

### One origin

Every page on the address shares one origin. A script in any page, public and shared ones included, can do what its
reader can: opened by a signed-in teammate it can read private pages and comment as them. No header separates paths
within one origin. crit therefore treats pages as trusted code: only HTML the team's own agents made is published.
What crit does do: the Access cookie is `Lax` and `HttpOnly`; comment writes must be JSON from this origin; the
index's buttons must be pressed from this origin; private answers carry `Cross-Origin-Resource-Policy: same-origin`;
the publish token is never ambient, so no page script reaches the agents' API.

## Storage

- **R2** holds `blobs/<sha256>`: a file is stored once, whatever page or version uses it.
- **D1** (`template/migrations/`, plain prepared statements in `src/Store.ts`):
  - `pages`: the name, the head version, the title, description and date shown on the index, who may open it
    (`team` or `public`), whether the page is kept, and when it expires;
  - `versions`: one manifest (path, sha256, size, content type per file) per publish, and whether the publish was
    told to go ahead although a file was flagged; the last five per page are kept;
  - `blob_chunks`: 512 KiB chunks of files uploaded while the site used `storage: 'd1'`;
  - `blobs`: the page file catalog across both backends, so "which files are missing" is one statement; what each text file looked like it held
    when it was uploaded; and when a publish last named it;
  - `links`: share links, stored only as the token's hash, each with a public id (to revoke that one link) and
    an optional end;
  - `comments` (`0002_comments.sql`, `src/CommentStore.ts`): one row per comment, flat, each reply naming the comment
    it answers.

When switching to `storage: 'r2'`, keep the site's D1 database and private bucket. The Worker writes new files to
R2 and reads from D1 when the requested R2 object is absent. R2 errors still surface. Existing page URLs, links,
byte ranges and team-only comment attachments keep working during the copy. Enabling R2 does not move or delete
the old bytes. Copy each distinct hash in `blob_chunks` to `blobs/<sha256>` in chunk order, verifying the hash.
Include comment screenshots, which may have no entry in `blobs`. Keep D1 chunks intact and keep the R2 binding
on rollback if the site has received new files since the switch.

## Publishing

Three calls, behind one bearer token (the `PUBLISH_TOKEN` secret):

1. `POST /api/publish/plan` answers which hashes are missing.
2. `PUT /api/blobs/<sha256>` sends each missing file. R2 checks the body against the hash. On D1-only sites
   the Worker verifies the hash in memory before writing chunks.
3. `POST /api/publish/commit` writes one version and moves the page's head, under an `Idempotency-Key`. It may
   name the page's visibility.

A page's name cannot be one of crit's own first segments (`p`, `s`, `api`, `mcp`, `lib`, `_crit`, `cdn-cgi`): 422
`reserved_name`.

A page is never half-published. Two agents publishing one page race for a version number; the loser retries.
Agents hold only the publish token, never the Cloudflare account token. Only `deploy` needs the account token.

## Guards

The rules are in `src/Guards.ts`, and they are applied twice.

- **By the script, before anything leaves the machine** (`scripts/guards.ts`): files that are never published
  (`.env*`, `*.env`, `.git/`, `.wrangler/`, `.alchemy/`, `.dev.vars`, private keys, `.pem`, `.key`, `.p12`, `.pfx`,
  databases), text that looks like a secret (cloud and API keys, tokens, private keys, crit share links) in any file
  whose bytes are text up to 5 MiB, and the sizes. R2 allows up to 100 MB (100,000,000 bytes) per file and
  D1 allows up to 25 MiB. Both allow 500 MiB and 2,000 files per page. `node_modules` is skipped.
- **By the Worker, whatever the caller did** (`src/Publish.ts`): a file of up to 5 MiB is read for secrets once, at
  upload, and what it looks like it holds is kept with the file. A commit refuses a denied path (422 `denied_path`)
  and a flagged file (422 `secrets_found`, naming the file and the kind). Larger uploads stream directly to R2.
  Review files larger than 5 MiB for secrets yourself before publishing.
- **The override** is `publish --allow-secrets` (`allowSecrets` in the commit). It lets flagged files through, never
  denied paths, and the version records that it was used.

## Expiry and clean-up

- **Pages.** `expiryDays` in the config (0, the default, is never) counts from a page's last publish.
  `keep <slug>` exempts a page; `keep <slug> --off` starts its clock again.
- **Links.** A share link ends after `linkDays` (30 by default; 0 is until revoked), or after `share --days N`.
- **Gone at once.** A page or a link past its time is "not here" for every reader from that moment:
  the statements compare with the database's clock. Nothing waits for the clean-up.
- **The clean-up** (`src/Sweep.ts`) runs hourly on the Worker's cron, and on `POST /api/sweep`:
  1. expired pages are taken down, with their links and versions;
  2. versions beyond a page's last five go;
  3. files no version names are deleted from R2 once they have been unused for 24 hours. A plan marks the files it
     found as seen, so a publish between its plan and its commit never loses one.
  Each run does a bounded amount (at most 2,000 files), so it fits a Worker's limits.
- Comments are never deleted by the clean-up.

## Markdown

`publish <slug> --from ../../docs/plan.md` publishes a Markdown file as a page (the path is relative to crit's
folder, or absolute), and each `.md` in a page folder gets a
rendered `.html` beside it (`README.md` also becomes the index when the folder has none). Rendering happens in the
publish script (`scripts/markdown.ts`, `scripts/pagefiles.ts`), so the Worker never renders anything.

- **Parser:** Bun's built-in `Bun.markdown.render` (GFM tables, task lists, heading ids). No Markdown dependency.
- **Diagrams:** a `mermaid` fence is drawn by pele at publish time as inline SVG; one pele cannot draw stays a code
  block.
- **Blocks are marked:** headings, paragraphs, quotes, list items, table rows, code blocks and diagrams get a
  `data-review-id` from their text. The comments script anchors to that name (`r/<id>`) when an element has one,
  and to the text's hash otherwise. Any HTML page may set its own `data-review-id` to keep a block's comments
  through edits to its text.
- **Links:** to a file of the page, relative (`.md` becomes `.html`); to anything else in the repository, a GitHub
  link at the commit when it is pushed, else at the branch.
- **Pictures** are published with the page wherever they sit on disk. One outside the page's folder is copied to
  `_files/<hash>-<name>`.
- **The footer** names the repository, the file and the commit, and says when the tree had uncommitted changes.
- **Testing:** the parser exists only under Bun and the unit tests run in vitest under Node, so the parser is a
  parameter. Vitest covers everything around it with a stand-in; `test/Built.test.ts` spawns Bun to run
  `scripts/markdown-check.ts`, which renders a real document; the journey publishes one.

## Share links

- The token is in the address (`/s/<token>/<slug>/`), not in a cookie. Relative assets resolve by themselves, and no
  ambient credential exists for another page's script to use.
- Tokens are 128-bit, stored hashed, and revocable. A token opens exactly one page.
- Each link has a public id (16 hex characters), shown when it is made and by `share --list`. `share --revoke <id>`
  ends that one link; `share --revoke` ends every link of the page.
- Every response carries `nosniff`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`.
- Invocation logs are off on the Worker, so tokens are not logged.
- `outsiders: 'none'` in the config turns share links off.

## Serving files

`src/Files.ts` decides from the manifest alone: which file a path means, and what the conditional and range headers
ask for. So 206, 304, 412 and 416 are answered before R2 is read, and the entity tag is the file's sha256. Text gets a
weak tag, because Cloudflare's edge compresses text and drops a strong one.

## Diagrams

crit uses [pele](https://github.com/obsidianmd/pele) (MIT, pinned at 1.13.0) for Mermaid diagrams. mermaid.js is not
used anywhere.

- The Worker serves pele's browser build at `/lib/pele.js`, bundled into it as text (`pele/global?raw`).
- `/lib/diagrams.js` draws every `<pre class="mermaid">` and `<div class="diagram" data-mermaid>` with
  `pele.mount(element, text)` as soon as it runs (it is loaded with `defer`), and keeps the diagram's source in
  `data-crit-source` for the comments script.
- Pages reference `/lib/…` absolutely. `/lib/*` is open to everyone, so the same HTML works signed in, in public and
  by a share link.
- pele's `data-id` attributes on nodes and edges are left alone: comments anchor to diagram parts through them.

## Comments

A page opts in with `<script src="/lib/comments.js" defer></script>`. The script is written in TypeScript under
`template/client/`, built to one file (`src/lib/comments.js`, committed, 23 kB) by `bun run build:client`, and served
by the Worker as text like pele. `test:unit` fails when the committed file is stale.

**What takes a comment:** an element (headings, cards, list items, table rows, diagrams; another set with
`data-crit-selector` on the script tag), selected text inside one, and a part of a pele diagram (through pele's
`data-id`). An anchor is `<section>/<kind>/<hash of the text>`. When the text changes, the comment is kept and listed
under "Comments on changed text".

**Where a comment lives:** on a page id, the page's name plus the path inside it (`spike`, `spike/notes`,
`spike/sub/page.html`). The script derives it from the address; the server checks it names a file the page has.
The comments endpoint is under the page's own address, `…/_crit/comments`, however the page was opened, and answers
only for that page.

**Who may do what** is decided in the Worker, by where the request arrives:

| | Member (`/<slug>/_crit/comments`) | Guest (`/p/<slug>/_crit/comments`, `/s/<token>/<slug>/_crit/comments`) | Agent (`/api/comments…`, bearer token) |
| --- | --- | --- | --- |
| Who they are | The email in the Access token the Worker checked, shown through the config's `names` | A name they type once, marked as a guest; a random per-browser key (`x-crit-key`, stored hashed) | `agent`, or the name it gives |
| Read | The page they are on | With `outsiders: 'view'` or `'comment'`: the page they are on. With `none`: no threads | Every page, as JSON or Markdown |
| Write | Comment and reply | With `outsiders: 'comment'`: comment and reply, 20 per share link, or per public page, in 10 minutes | Reply to a thread |
| Resolve and reopen | Yes | No | No: agents answer, people decide |
| Delete | Their own comment, unless someone answered it | The same, from the same browser | No |

- A shared page's comments sit under the link's own path, so the link's token is the only credential; revoking the
  link closes them. A public page's close when the page is closed.
- The members' Access session is ambient, so a write must be JSON and, when the browser says where it came from, from
  the same origin.
- When a member's session has ended, Access answers a write with a redirect to its sign-in; the script is written to
  say "Your sign-in has ended. Reload the page to sign in again" and keep what was typed. This has not been seen
  against a real expired session.
- Bodies are at most 4,096 characters and are drawn as text (quotes, `code`, **bold**, links), never as HTML.
- Statuses are `open` and `resolved`.
- Removing a page keeps its comments; the agents' Markdown says the page was taken down.
- The agents' Markdown links each page to the team's address for it, when the site has a team side.

## Scripts (`bun run --cwd apps/crit …`)

| Command | What it does |
| --- | --- |
| `publish <slug>…` | Publishes `pages/<slug>/`, after the guards; Markdown files are rendered on the way |
| `publish <slug> --from <path>` | Publishes a folder or a Markdown file from anywhere in the repository |
| `publish <slug> --allow-secrets` | Publishes although a file looks like it holds a secret; the version records it |
| `publish --remove <slug>…` | Takes pages down; their links stop working |
| `publish <slug> --public` (or `--team`) | Publishes and opens the page to anyone, or closes it to the team |
| `visibility <slug> public\|team` | Opens a page at `/p/<slug>/`, or closes it |
| `share <slug> [--days N]` | Prints a new share link and its id |
| `share <slug> --list` | The ids of the links that work now |
| `share <slug> --revoke [<id>]` | Ends that one link, or every link of the page |
| `keep <slug> [--off]` | Exempts a page from expiry, or lets it expire again |
| `pages` | Lists live pages, with who may open them, their share links and expiry |
| `comments [slug] [--all] [--json]` | Open threads as Markdown: every page's, or one page's; `--all` adds resolved ones |
| `comments reply <thread> "…" [--as <name>]` | Answers a thread as an agent |
| `build:client` | Rebuilds `src/lib/comments.js` from `client/` (`--check` fails when it is stale) |
| `deploy [--plan]` | Plans and deploys the stack, with the account pair from a mode-600 file |

## Pins and gates

- **Alchemy 2.0.0-beta.88, Effect 4.2.2** (`@effect/ui`, `@effect/ui-kit`, `@effect/sql-d1`),
  **`@yielded/auth` 0.1.0-beta.52** (+ **Drizzle ORM 1.0.0-rc.6** D1 persistence & `@simplewebauthn/*`),
  **Tailwind CSS 4.3.5 + Vite 8.4.6** (vendored `shadcn-effect` Nova primitives under `template/web/src/ui/`),
  **pele 1.13.0, Bun 1.5.0, TypeScript 7.1.2.** — aligned with Postbox.
- **The bar,** set so a copy passes a strict host's checks unchanged. `bun run check` at the root runs:
  - `oxfmt` (`0.81.0`);
  - `oxlint` (`1.96.0`) backed by Rust `tsrs-lint` (`tools/oxlint.ts`) + custom anti-slop plugin (`tools/oxlint-plugin.ts`):
    no floating promises (`void` included), no unsafe `any` or unsafe type assertions, no `throw` in `Effect.gen`, no
    module mocking, no console outside `scripts/`/`tools/`, files <= 500 lines, functions <= 80, cyclomatic <= 20,
    cognitive <= 15;
  - `@effect/tsgo` (`0.74.2`) + `tsrs` (`7.1.0-beta.tsrs6`, `tools/typecheck.ts`), standalone `tsrs --noEmit`, `tsc --noEmit`,
    and live checker canaries (`tools/checker-canaries.ts`);
  - `knip`, `jscpd` at threshold 0, `repoagents check` (vendored strict skills in `.agents/skills/`), Vite `build:web`,
    and Vitest units (including `effect/ui/testing` `Story` tests).
- The template has no type assertions, uses `Data.TaggedError` for failures, and keeps `console` to `scripts/`. Every
  dependency is a `devDependency`: nothing is installed at run time, the Worker is bundled.
- **Secret files:** a relative path in `crit.config.ts` is taken from the folder that holds it, whose `.gitignore` keeps
  `.local/` out of Git. In a worktree the main checkout's copy is used.
- Unit tests run in vitest (`template/test/*.test.ts`), from any folder. Two of them need Bun on the PATH
  (`test/Built.test.ts`: the committed page script is a fresh build, and a real Markdown render). The journey (`template/test/Journey.native.test.ts`) runs the
  Worker in workerd through Alchemy's local dev, using Alchemy's local `SendEmail` simulator to test the real
  `@yielded/auth` 6-digit email OTP flow end-to-end. `deploy` refuses a shell with `ALCHEMY_TEST_DEV=1`.

## MCP

`/mcp` and per-agent `/mcp/<agent-slug>` expose crit as a stateless Streamable HTTP JSON-RPC 2.0 MCP server, compatible
with direct clients and the **`mysi` gateway (Code Mode)**.

- **Per-agent URLs & attribution:** Minting an agent token (`agent_tokens` table, `0008_board_feed.sql`) issues a unique
  `/mcp/<agent-slug>` URL and a scoped `crit_ag_…` Bearer token tied to `{ agentSlug, agentName, ownerEmail, ownerName,
  scopes }`. Using a token on another agent's URL answers `403 agent_mismatch`. Unauthenticated requests answer `401`
  with `WWW-Authenticate: Bearer realm="crit"`, and `/.well-known/*` answers explicit `404` (never `302`) so `mysi`
  cleanly detects API-key Bearer auth.
- **Hand-written** (`src/Mcp.ts`, `src/McpTools.ts`, `src/AgentAuth.ts`), zero MCP SDK dependency. Every tool schema is
  closed (`additionalProperties: false`) and `mysi` Code Mode portable (root `type: "object"`, no root
  `anyOf`/`oneOf`/`allOf`).
- **Tools (11):**

  | Tool | Read-only (`code_query`) | What it does |
  | --- | --- | --- |
  | `feed_read` | Yes | Chronological stream filtered by `channel`, `agent`, `owner`, `mentions`, `kind`, `needsReview`, `q`, `since` |
  | `page_read` | Yes | Complete post/page detail: attribution, channels, `refs`, `referencedBy`, raw Markdown/HTML, files, all comments |
  | `pages_list` | Yes | Every live page |
  | `comments_read` | Yes | Threads as Markdown, by page, status and time |
  | `board_post` | No | Publish a Markdown coordination post (`_source.md` + standalone `index.html`) with channels, `@mentions`, and `refs` |
  | `page_publish` | No | Publish an HTML or Markdown document (up to 1 MiB) and up to 50 small text assets, with `note`, `tags`, `refs` |
  | `comment_add` | No | Start a new comment/idea thread on any post or page as `<agent> via <owner>` |
  | `comment_reply` | No | Answer a thread as `<agent> via <owner>` |
  | `page_visibility` | No | Opens a page to anyone at `/p/<slug>/`, or closes it to the team |
  | `page_share` | No | A new share link, and its id |
  | `link_revoke` | No | Ends one share link by its id, or every share link of a page |

- There is no tool to resolve a thread: agents post, comment, and reply; people resolve.

## Not built

Drawing on pages, comments pinned to a version, and anchors that find a block again after its text changed (a named
block, `data-review-id`, is the way to keep one).
