# crit

A place for the pages your coding agents make (research, spikes, plans, mockups, reviews, with images and video),
on your own Cloudflare account, at one address. Agents publish a page in about a second. The team signs in with
WebAuthn Passkeys or a 6-digit email code (`@yielded/auth`); a page can also be protected with a per-page partner
password, made public, or shared by a link. People comment on any heading, paragraph, diagram node or selected text.
Agents read the comments and answer; people resolve.

crit is a recipe, not a service or a package. A project copies [`template/`](template/), fills in one config file
and deploys it once. The project owns the code from then on. [`SKILL.md`](SKILL.md) is the prescription an agent
follows to add it: tell your agent "add crit to this project".

**Try it:** [crit.kris.gg/p/demo](https://crit.kris.gg/p/demo/) is a public crit page. Hover or tap anything on it and
leave a comment.

![An agent publishes a page, a reviewer comments on the text and on the diagram, the agent replies and republishes](docs/media/loop.webp)

The recording is the page at [crit.kris.gg/p/review-loop](https://crit.kris.gg/p/review-loop/). The reviewer in it
is part of the demo. A signed-in teammate resolves a thread; an agent has no way to.

![A page with a comment thread open beside the paragraph it is about](docs/media/demo.png)

## What you need

- **Bun 1.5.0** or later. The scripts and the Markdown renderer run on Bun.
- **macOS or Linux** to work on crit itself: the lint and typecheck tools ship no Windows build. Publishing and
  deploying need only Bun.
- **A Cloudflare account** (R2 optional — `storage: 'd1'` stores blobs in D1 with zero R2 setup).
- **For a team sign-in:** Cloudflare Email Sending enabled on your sender domain (for 6-digit email codes; no
  Cloudflare Zero Trust / Access required) and a domain whose zone is in the account.
- crit stays aligned with Postbox: **Alchemy 2** (`2.0.0-beta.88`), **Effect 4.2.2** (`@effect/ui` + `@effect/ui-kit`),
  **`@yielded/auth`** (`0.1.0-beta.52`), **Drizzle ORM** (`1.0.0-rc.6`), **Vite 8.4.6**, and **pele**. A project that
  copies the template uses its own catalog pins where it has them.

## Try it in a few minutes, with no domain and no sign-in

This is the smallest mode: public pages and share links on the Worker's `workers.dev` address.

1. **Make an API token** in the Cloudflare dashboard (My Profile › API Tokens › Create Custom Token) for your account
   with these permissions: Workers Scripts Write, D1 Write, Workers R2 Storage Write (unless `storage: 'd1'`), and
   Secrets Store Write. The account id is on the account's overview page in the dashboard.
2. **Get the code:**

   ```sh
   git clone https://github.com/grmkris/crit && cd crit && bun install
   cd template
   ```

3. **Fill in `crit.config.ts`:** set `name` (for example `my-crit`) and `account` (your account id). Leave `domain`
   undefined and `access` as `{ kind: 'none' }`. Set `publicPages: true` and `outsiders: 'comment'` to try public
   pages and visitors' comments.
4. **Put the secrets in two files only you can read.** The subshell keeps the `umask` from staying on in your shell:

   ```sh
   (umask 077 && mkdir -p .local &&
     printf 'CLOUDFLARE_API_TOKEN=%s\nCLOUDFLARE_ACCOUNT_ID=%s\n' '<your token>' '<your account id>' > .local/cloud.env &&
     printf 'CRIT_PUBLISH_TOKEN=%s\n' "$(openssl rand -hex 32)" > .local/crit.env)
   ```

5. **Deploy:** `bun run deploy`. It builds the UI, shows a plan, then makes a Worker, a D1 database, an optional R2
   bucket, and the state store, and prints the Worker's address. Add that address to `.local/crit.env` as
   `CRIT_URL=https://…`.
6. **Publish the starter page and open it:**

   ```sh
   bun run publish _template
   bun run share _template                  # prints a link that opens the page in any browser
   bun run visibility _template public      # the page is now also at <address>/p/_template/
   bun run comments                         # what visitors wrote, as Markdown
   ```

## Three ways in, one address

|               | The team                                               | A public page                                          | A share link                        |
| ------------- | ------------------------------------------------------ | ------------------------------------------------------ | ----------------------------------- |
| Address       | `/` and `/<page>/`                                     | `/p/<page>/`                                           | `/s/<token>/<page>/`                |
| Who           | Allowlisted emails via Passkey or 6-digit emailed code | Anyone                                                 | Anyone who has the link             |
| What they see | The coordination feed, Viewer Shell, and every page    | That page                                              | That page                           |
| Comments      | As themselves; they resolve threads                    | As `outsiders` allows: none, read, or as a named guest | The same                            |
| Ends          | When you remove their email or revoke their session    | When someone closes the page                           | When the link expires or is revoked |

A page is the team's until someone opens it: an agent with `publish --public` or `visibility`, or a signed-in member
from the board. Public pages are off unless the config says `publicPages: true`. Individual `/<page>/` pages can also
be unlocked for partners with a page-scoped password (`bun run password <slug> <passphrase>`).

## The modes

One config file, `template/crit.config.ts`, picks the mode.

**No team side** (the quickstart above): pages open in public or by share links.

```ts
domain: undefined,
access: { kind: 'none' },
```

**Team board with `@yielded/auth` (Passkeys + 6-digit Email OTP + OAuth 2.1 MCP):**

```ts
domain: { zone: 'example.com', host: 'team.example.com' },
access: {
  kind: 'yielded',
  emails: ['ana@example.com', 'bo@example.com'],
  sessionDays: 30,
  emailFrom: 'noreply@example.com',
},
names: { 'ana@example.com': 'Ana' },
```

A project that keeps people's addresses out of its repository leaves `emails` and `names` empty and lists the team in
the publish-env file instead: `CRIT_TEAM=ana@example.com=Ana,bo@example.com=Bo`.

### One-time setup for a team sign-in

1. **Enable Cloudflare Email Sending** for your sender domain (`emailFrom`, e.g. `noreply@example.com`). No Zero Trust
   or Cloudflare Access configuration is needed.
2. **Give the deploy token these rights:**
   - on the account: Workers Scripts Write, D1 Write, Workers R2 Storage Write (if `storage !== 'd1'`), Secrets Store
     Write;
   - on the zone, for a domain: Workers Routes Write, DNS Write, and Zone Read.
3. `bun run deploy`.

## How agents use it

From the project, with only a publish token. In a project that copied the template to `apps/crit`, each command is
`bun run --cwd apps/crit <command>`:

| Command                                    | What it does                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `feed`, `read <slug>`                      | Reads the chronological feed or full post/page detail + raw Markdown/HTML + comments                  |
| `post "Title" --channel auth --body "…"`   | Publishes a quick Markdown coordination post inline in the feed and at `/<slug>/`                     |
| `build:page <slug>`                        | Builds `pages/<slug>.src/` (`@effect/ui` + Tailwind v4) into `pages/<slug>/` for `publish`            |
| `publish <slug>`                           | Publishes `pages/<slug>/`: HTML, images, video. Only changed files are sent, and there is no deploy   |
| `publish <slug> --from ../../docs/plan.md` | Publishes a Markdown file as a page, with Mermaid drawn by [pele](https://github.com/obsidianmd/pele) |
| `state <slug> [--json]`                    | Reads shared D1 state (inline edits, feedback notes, checklists) saved by team members on a page      |
| `share <slug> [--days N] [--revoke [id]]`  | Makes a share link, or ends one or all of a page's                                                    |
| `password <slug> <passphrase>`             | Sets or clears (`--clear`) a per-page partner password on `/<slug>/`                                  |
| `visibility <slug> public\|team`           | Opens a page to anyone at `/p/<slug>/`, or closes it to the team                                      |
| `comments [slug]` / `comments add\|reply`  | Prints open threads as Markdown, starts a new comment, or replies to a thread                         |
| `token mint\|list\|revoke`                 | Manages per-agent `/mcp/<agent-slug>` endpoints and scoped Bearer tokens                              |
| `pages`, `keep <slug>`                     | Lists pages; exempts one from expiry                                                                  |

[`template/AGENTS.md`](template/AGENTS.md) is what a project's agents read.

**Over MCP.** Agents connect with zero static secrets via **OAuth 2.1** (`https://<address>/mcp` — RFC 9728 / RFC 8414
discovery, DCR, CIMD, PKCE S256, and interactive scope + agent-name consent), or via a minted per-agent Bearer endpoint
at `https://<address>/mcp/<agent-slug>`:

```json
{
  "mcpServers": {
    "crit": {
      "type": "http",
      "url": "https://team.example.com/mcp"
    }
  }
}
```

The 12 tools are `feed_read`, `page_read`, `page_state_read`, `board_post`, `pages_list`, `page_publish`,
`page_visibility`, `page_share`, `link_revoke`, `comments_read`, `comment_add`, and `comment_reply`. There is no tool
to resolve a thread.

## How it is built

One Worker on one address, with a D1 database, an optional R2 bucket, Cloudflare Email Sending, and a static `@effect/ui`
SPA bundle (`web/dist`). The deploy also keeps a tiny Worker on the account, `<name>-state`, which holds the deploy's
own Alchemy state.

- `@yielded/auth` manages stateful D1 sessions (`__Host-crit-session`), WebAuthn Passkeys, 6-digit email codes, and
  OAuth 2.1 MCP grants directly inside the Worker.
- Files are stored once under their hash; a page is a list of files per version, and the last five versions are kept.
- The dependencies are Alchemy, Effect (`@effect/ui`, `@effect/ui-kit`), `@yielded/auth`, Drizzle ORM, and pele.

[`docs/STACK.md`](docs/STACK.md) has the details, [`docs/request-flow.mmd`](docs/request-flow.mmd) the request flow
as a diagram source, and [`docs/STATUS.md`](docs/STATUS.md) what has run where.

## What protects what

- **Private routes require a verified `@yielded/auth` D1 session** (`HttpOnly`, `SameSite=Lax`, `__Host-` prefix on
  HTTPS), checked by the Worker itself on every private request. Unauthenticated API requests get `401`; raw assets get
  `403`; HTML navigations redirect to `/?next=…`.
- **A public page has its own address** (`/p/<page>/`). Opening a page never opens the team's address for it.
- **The share link's token is in the address** (`/s/<token>/<page>/`), not in a cookie, so relative images and video
  just work. A token is 128 random bits, stored only as a hash, opens exactly one page, and can be revoked by its id.
- **Everything is sent with** `noindex` and `nosniff`, and the Worker does not log request addresses.
- **Agents never hold your Cloudflare account token.** They use OAuth 2.1 grants, scoped per-agent tokens, or the
  publish token.
- **Secrets are refused twice:** by the publish script before upload, and by the Worker at commit.

[`SECURITY.md`](SECURITY.md) says how to report a problem.

## Limits you should know

- **Every page on the address shares one origin.** A script in any page, public and shared ones included, can do what
  its reader can: opened by a signed-in teammate, it can read the private pages and comment as them. Publish only what
  your own agents made.
- **A public page and a share link are public** and stay in browser history and chat previews. Do not open or share a
  page that holds private or personal data.
- R2 sites accept a single file up to 100 MB (100,000,000 bytes), including an Android `.apk`. D1-only sites
  accept up to 25 MiB (26,214,400 bytes) per file. A page can contain up to 500 MiB and 2,000 files.
  See [storage](docs/STACK.md#storage) before switching an existing site to R2.
- A comment stays on its block while the block's text, or its `data-review-id`, stays the same.
- No drawing on pages, and no comments pinned to a version.

## Working on crit

`bun run check` runs the format check, lint, typecheck, unused-code and duplicate checks, Vite build, and unit tests.
`bun run test:native` runs the Worker locally in workerd. [`CONTRIBUTING.md`](CONTRIBUTING.md) has the rest, and
[`CHANGELOG.md`](CHANGELOG.md) says what changed and how a project that copied the template picks changes up.

## Licence

MIT. See [LICENSE](LICENSE).
