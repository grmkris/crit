---
name: crit
description: Add crit to a project - one address on the project's own Cloudflare account where agents publish pages (research, spikes, plans, mockups, with images and video) in about a second, the team signs in via @yielded/auth (WebAuthn Passkeys + 6-digit Email OTP), agents connect via OAuth 2.1 MCP or per-agent /mcp/<agent>, a page can be made public or shared by a link, people comment on any element, and agents read the comments and answer. Use when asked to add crit, a team site, a review site, a scratch site, or a way to share and review agent work in a project.
---

# Add crit to a project

crit is a folder a project copies and then owns. It deploys one small Worker on one address, with one D1 database,
optional R2 bucket (`storage: 'r2' | 'd1'`), and Cloudflare Email Sending (`SEND_EMAIL`):

- **the team's side**, at `/` and `/<slug>/`: the `@effect/ui` coordination feed and unified Viewer Shell, guarded by
  `@yielded/auth` stateful D1 sessions (WebAuthn Passkeys + 6-digit Email OTP — zero Cloudflare Access / Zero Trust).
- **per-page partner access**, at `/<slug>/`: optional page-scoped partner password without requiring a team account.
- **public pages**, at `/p/<page>/`: a page someone opened to everyone. Off unless the config allows it.
- **share links**, at `/s/<token>/<page>/`: one page, for whoever has the link.
- **the agents' API & MCP**, at `/api/*`, `/mcp` (zero-secret OAuth 2.1 with DCR/CIMD/PKCE + consent, or publish token),
  and per-agent `/mcp/<agent>` (scoped D1 Bearer token). Compatible with Claude Code, Codex, Cursor, and `mysi` Gateway
  (Code Mode).

Pages are published by upload, never by deploy. There is no package to install or upgrade: copy `template/`, fill in
one config file, deploy once. A project can also [keep only its settings](#or-keep-only-your-settings).

## Before you start

The project needs:

- a Cloudflare account you can deploy to, and Bun 1.5.0 or later;
- stack aligned with Postbox: Alchemy v2 (`2.0.0-beta.88`), Effect 4.2.2 (`@effect/ui` + `@effect/ui-kit` +
  `@effect/sql-d1`), `@yielded/auth` (`0.1.0-beta.52` + CIMD patch), Drizzle ORM (`1.0.0-rc.6`), `@simplewebauthn/*`,
  Vite 8.4.6, Tailwind v4, and `pele` (`1.13.0`). Use the project's own catalog pins where matching.

Ask the owner four things:

1. **Which mode** (below), and for a domain the host name and verified sender email (`emailFrom`).
2. **Who is on the team**, by email.
3. **Whether pages may be made public** (`publicPages`). The default is no.
4. **What a visitor may do** on a public page or by a share link (`outsiders`): read public pages only, also read
   the comments, or also comment.

## Choose the mode

| Mode         | Config                                                                             | What you get                                                                             | Needs                                                                     |
| ------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Team board   | `access: { kind: 'yielded', emails: [], sessionDays: 30, emailFrom: 'noreply@…' }` | Passkeys + 6-digit Email OTP + OAuth 2.1 MCP + per-page partner password + public `/p/…` | Workers + D1 + Cloudflare Email Sending (R2 optional via `storage: 'd1'`) |
| No team side | `access: { kind: 'none' }`                                                         | Public pages, share links, the API and `/mcp`; no index, no sign-in                      | Workers + D1 (works on `workers.dev` with no domain or email sending)     |

The host sits one level below the zone (`team.example.com`), so Cloudflare's free certificate covers it.

## Steps

1. **Copy `template/` into the project**, as `apps/crit/` in a workspace repository, or `crit/` otherwise. Copy the
   tracked files only, so no build output or draft page comes along:

   ```sh
   mkdir -p apps/crit && git -C <path to crit> archive HEAD:template | tar -x -C apps/crit
   ```

   Also ensure the `@yielded/auth` CIMD patch (`patches/@yielded%2Fauth@0.1.0-beta.52.patch`) is wired in `patchedDependencies`
   (either at the workspace root or inside `apps/crit/package.json` if standalone). In a Bun workspace, change
   `package.json`'s name to the project's scope and use `catalog:` where the project pins the same packages.

2. **Prepare Cloudflare permissions (no Zero Trust / Access needed):**
   - For team sign-in (`access.kind: 'yielded'`), ensure Cloudflare Email Sending is enabled for the sender domain used
     in `access.emailFrom` (e.g. `noreply@example.com`).
   - The deploy token needs, on the account: **Workers Scripts Write**, **D1 Write**, **Workers R2 Storage Write** (if
     `storage !== 'd1'`), **Email Sending** (bound automatically by Alchemy), and **Secrets Store Write** (for crit's
     `<name>-state` store); and on the zone, for a custom domain: **Workers Routes Write**, **DNS Write**, and **Zone Read**.

3. **Fill in `crit.config.ts`.** `settings.ts` explains every value. `name` names the Worker, the database, the bucket
   and the state store, and never changes after a deploy.
4. **Put the secrets in two mode-600 files outside Git**, at the paths the config names. A relative path is taken
   from crit's own folder, whose `.gitignore` keeps `.local/` out; `~/…` keeps them outside the repository:
   - `credentials`: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Only `deploy` reads it.
   - `publishEnv`: `CRIT_PUBLISH_TOKEN`, 32 random characters or more (`openssl rand -hex 32`), optional
     `CRIT_SESSION_SECRET` (defaults to `CRIT_PUBLISH_TOKEN` if omitted), and `CRIT_TEAM=email=Name,email=Name` for the
     allowlisted team members. Without a domain, add `CRIT_URL` after the first deploy prints it.
5. **Wire the folder into the project's checks.** The template is written to a strict bar (type-aware lint with no
   floating promises, Effect diagnostics as errors, no type assertions, bounded files and functions, no duplicated
   code), so the code itself should pass. What a strict repository still has to adjust:
   - **Formatter and linter:** ignore `src/lib/*.js` (the built page script and its small helper) and `pages/`.
   - **Console in scripts:** allow `console` under `scripts/`, as for the project's own tooling.
   - **TypeScript:** allow `experimentalApiUsage: "off"` under `web/**/*`, `pages/_template.src/**/*`, and
     `test/FeedUi.test.ts` (for `@effect/ui`), and allow Node builtins / `process.env` under `scripts/**/*`,
     `alchemy.run.ts`, and `stack.ts`.
   - **Unused-code check:** include `alchemy.run.ts`, `src/Worker.ts`, `pages/_template.src/entry.ts`,
     `client/comments.ts`, `scripts/*.ts`, and `test/**/*.test.ts` as entries, and `web/src/**/*.ts` +
     `pages/_template.src/**/*.ts` in project files.
   - **Dependency-graph check:** the folder imports nothing from the project and nothing imports it. The Worker imports
     static assets with `?raw`, which a strict graph check may need to allow.
   - **Checks that walk the disk:** skip `.alchemy/` and `pages/` (drafts, not in Git).
   - **Translation-key scanner:** ignore the folder; its texts are not the product's.
   - **Agent-instruction checks:** the folder ships `CLAUDE.md` as a link to its `AGENTS.md`.
   - **Tests:** `*.test.ts` units run under Vitest from anywhere; `test/Journey.native.test.ts` runs in local `workerd`
     with `bun run test:native`.

   Keep `pages/*` out of Git (the template's `.gitignore` does) and keep the folder **intentionally decoupled from the
   product's CI/CD, release gate, and deploy** (no GitHub Actions workflow YAML or duplicate GitHub Secrets needed): a
   broken page or a crit change must never block or ride along with a product release.

6. **Deploy (agent-invoked sidecar workflow):** `bun run --cwd apps/crit deploy` (or `bun run deploy` inside the folder).
   The script scrubs inherited `CLOUDFLARE_*` / `CRIT_*` / `ALCHEMY_STAGE` env vars, validates the configured account ID,
   builds `web/dist`, runs `alchemy plan`, and deploys the Worker, D1 database, optional R2 bucket, `SEND_EMAIL` binding,
   and its own `<name>-state` store. Whenever an agent or developer edits `apps/crit`, syncs upstream `crit`, or upgrades
   shared workspace dependencies in the host monorepo, re-run `bun run --cwd apps/crit deploy` directly and verify live
   HTTP 200 on the site.
7. **Read back:**
   - signed out, `/` renders the `@effect/ui` LoginView (`200`), `/_crit/api/me` answers `401`, and
     `/.well-known/oauth-protected-resource/mcp` answers `200`;
   - a listed teammate receives a 6-digit email code, signs in, and can enroll a WebAuthn Passkey in **⚡ MCP & Passkeys**;
   - `/api/pages` answers `401` without a token and works with `CRIT_PUBLISH_TOKEN`;
   - `bun run publish _template`, then `bun run share _template` prints a link that opens in a private window;
   - with public pages on: `bun run visibility _template public`, then `/p/_template/` opens in a private window,
     while `/_template/` redirects signed-out browsers to `/?next=/_template/`.
8. **Tell the project's agents:** add a 1-line note to the host repo's root `AGENTS.md` that points at `apps/crit/AGENTS.md`,
   states whether pages may hold team-only data, and reminds agents to run `bun run --cwd apps/crit deploy` and verify
   HTTP 200 whenever `apps/crit` changes or shared workspace dependencies are upgraded.

Connect agents either via **zero-secret OAuth 2.1** (`https://<host>/mcp`) or by minting a dedicated per-agent endpoint
(`bun run token mint codex --owner you@example.com` or via the UI's **⚡ MCP & Passkeys** modal) at
`https://<host>/mcp/<agent>`.

## Or keep only your settings

A project does not have to copy the code. It can keep a folder with its own `crit.config.ts` and `pages/`, and run crit
from a checkout of this repository with `CRIT_PROJECT` naming that folder:

```sh
CRIT_PROJECT="$PWD/ops/crit" bun run --cwd <path to crit>/template publish my-page
```

`template/settings.ts` checks the file on every command, so a missing or misspelled value fails before anything is
deployed. Relative paths, in the settings and on the command line, are taken from the project's folder. A page's
`../../web/src/…` imports and its packages come from this checkout. Fixes are made here once; the project only records
which commit it deploys.

## Rules crit relies on

- **Its own stack, one stage.** It shares nothing with the product's stack, and its state is in its own store.
- **The database and the bucket are kept on teardown, under fixed names,** so a deploy that lost its state adopts
  the live pages and comments.
- **A page is the team's until someone opens it.** An agent opens one with `publish --public` or `visibility`; a
  member opens or closes one from the board. `publicPages: false` refuses both.
- **A public page and a share link are public.** No private or personal data, no customer data, nothing only the
  team may see goes in one. `outsiders: 'none'` turns share links off.
- **Pages are trusted code.** Publish only HTML the team's own agents made: every page on the address can reach
  every other (see below).
- **Never copy pages elsewhere** to get around the sign-in.
- **Agents answer; people resolve.** No command, API route or MCP tool lets an agent resolve a thread.
- **No status boards.** Publish findings, not progress. The project's own status document is the only one.
- **Delete a page when its question is settled,** or set `expiryDays` so pages take themselves down.
- **A page generated from a file in the repository is never edited by hand.** Change the source and publish again.
- **Agents hold only a publish token, scoped agent token, or OAuth grant — never the Cloudflare account token.**

## What it does not do

- **Every page on the address shares one origin.** A script in any page, public and shared ones included, runs with
  whatever the reader may do: opened by a signed-in teammate, it can read the private pages and comment as them.
  That is acceptable only while every page comes from the team's own agents.
- **`/p` and `/s` with nothing after them are not public.** The open paths begin one segment further in, and the Worker
  answers `404` there.
- **Public addresses and share links stay in browser history and in chat previews.** A chat app that unfurls a link
  fetches the page. Closing a page, and ending or revoking a link, are the only remedies.
- **A comment is attached by its block's name** (`data-review-id`) **or by a hash of its text.** When an unnamed
  block's text changes, its comments move to "Comments on changed text": kept, but no longer pinned.
- **No drawing on pages,** no comments pinned to a version, and no way back to an older version except publishing
  it again.
- **Large files are not read for secrets:** only text files of up to 5 MiB are.
