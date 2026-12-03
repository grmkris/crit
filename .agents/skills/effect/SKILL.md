---
name: effect
description: Write or review Effect 4 code in simple-ai-translate — Context.Service, Layer, Schema, typed errors, tracing spans, concurrency, and @effect/vitest. Use before changing any Effect code or runtime composition.
---

# Effect 4 in `simple-ai-translate`

This repository pins Effect 4 (`effect` in root `package.json` catalog). Effect 3 habits and memory are unreliable; always consult the installed package first.

## Read first

1. `node_modules/effect/AGENTS.md` — official guidance for this exact Effect 4 version.
2. `node_modules/effect/ai-docs/src/index.md` — topic guides for Schema, HTTP, SQL, observability, and testing.
3. Installed declarations under `node_modules/effect/` when a guide is silent.

## Repository rules

- `heavy --wait bun run typecheck` runs `@effect/tsgo` packaged `tsrs` (TypeScript 7 + Effect 4 diagnostics). Never grow `tools/suppressions.json` unreviewed.
- Define services with `class MyService extends Context.Service<MyService, MyShape>()('@simple-ai-translate/...')` and attach `static readonly layer = ...`.
- Reusable effectful functions use `Effect.fn('SimpleAiTranslate.<Area>.<operation>')` for tracing spans (or `Effect.fnUntraced` for hot helpers).
- Expected failures are `Schema.TaggedError` values in the error channel; never `throw` inside `Effect.gen`/`Effect.fn` (`repo/no-throw-in-effect-gen`).
- Always bound dynamic concurrency (`repo/no-unbounded-fanout`) and retry schedules (`repo/no-unbounded-retry`).
- Never call `Effect.run*` outside declared boundaries in `tools/lint-effect-boundaries.ts` (`repo/no-effect-run-outside-boundary`).
- Decode untrusted boundary inputs with `Schema`.
- Browser code (`apps/web`) imports contracts (`@simple-ai-translate/protocol`) only, never server adapters (`bun run graph:check`).
