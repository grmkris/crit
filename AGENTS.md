# crit: agent instructions

crit is a recipe: `SKILL.md` says how to add it to a project, and `template/` is what the project copies and then
owns. Read `SKILL.md`, `docs/STACK.md` and `docs/STATUS.md` before substantial work.

**Branch and commits.** Work on `main`. Make one commit per coherent change, using explicit paths. Never stash, reset
or bypass hooks.

**Checks.** `bun run check` (Rust `oxfmt`, Rust `oxlint` backed by `tsrs-lint` + anti-slop plugin, `@effect/tsgo` `tsrs`,
`tsrs`, `tsc`, `canaries:check`, `knip`, `jscpd`, `repoagents check`, Vite `build:web`, and Vitest units) before every
commit. The journey, `bun run test:native`, builds the Effect UI bundle and runs the Worker in workerd; run it after any
change under `template/src`, `template/web`, `template/scripts` or `template/stack.ts`.

**The template's bar,** so a strict project can copy it unchanged:

- no type assertions (decode with Schema), `Data.TaggedError` / `Schema.TaggedError` for failures;
- no file over 500 lines and no function over 80 (cyclomatic <= 20, cognitive <= 15, max depth <= 4);
- `console` only under `scripts/` and `tools/`;
- unit tests in Vitest (including `@effect/ui/testing` `Story` tests), the journey in `*.native.test.ts`;
- stack stays aligned with Postbox: Alchemy v2, Effect 4.2.1 (`@effect/ui` + `@effect/ui-kit`, zero React),
  `@yielded/auth` (Passkeys + 6-digit Email OTP + OAuth 2.1 MCP), vendored `shadcn-effect` Nova Tailwind v4
  primitives (`template/web/src/ui/`), Vite 8, and `pele`;
- nothing in `template/` names a project: every such value is in `crit.config.ts`.

**Product rules:**

- Agents never get a hand-kept status page — publish findings, research, mockups, and coordination posts.
- Agents post, comment, and reply (`<agent> via <owner>`); only people resolve. No script, route or tool lets an agent
  resolve a thread.
- Every agent can connect via OAuth 2.1 (`/mcp` with PKCE + consent) or its own `/mcp/<agent-slug>` URL and scoped D1
  token so MCP clients and gateways (`mysi` Code Mode) never collide on a shared URL.
- A page is the team's until someone opens it. A public page and a share link are public.
- Nothing private is served without a verified `@yielded/auth` stateful D1 session checked by the Worker itself (no
  Cloudflare Access).
- No secrets, account ids or personal data in Git or tool output.

`template/AGENTS.md` is for the agents of a project that uses crit, not for work on this repository.
