---
name: effect-ui
description: Build, style, debug, and test Effect UI (@effect/ui, @effect/ui-kit, @effect/ui-devtools) components in simple-ai-translate. Use before creating or modifying any frontend Component, Command, Subscription, Query, Provider, SSR entry, or Story/Scene/Play test.
---

# Effect UI in `simple-ai-translate`

`@effect/ui` is a Layer-composed Elm Architecture frontend library where every Component is a self-contained program with Schema-typed `props`, `model`, `message`, and optional `events`.

## Read first

1. `EFFECT_UI.md` at repository root (verbatim, hash-verified copy of `repos/effect-ui/LLMS.md` pinned to the exact installed snapshot commit).
2. `repos/effect-ui/DEVTOOLS.md` for DevTools overlay, Time travel, Node MCP server, and WebMCP.
3. Installed declarations under `node_modules/@effect/ui/dist/` and `node_modules/@effect/ui-kit/dist/` when an API detail is unclear. Never assume Foldkit 0.x APIs (`defineMessageUnion`, `Update.foldChild`, `h.submodel`, `OutMessage`) apply here.

## Component architecture

- **Self-contained Components**: Define with `Html.component({ name, props?, model, message, events?, shares?, reads?, queries? }).make({ init, update, subscriptions?, view | parts })`.
- **Messages**: Define with `UiSchema.TaggedEnum({ ... })`. Update handlers receive `$` and payload: use `$.evolve({ ... })`, `$.run(Cmd.make({ ... }))`, `$.emit(...)`, and `$.send(Provider, msg)`.
- **Four state homes** (keep Models minimal):
  1. Component's own mutable UI state -> its `model`.
  2. Shared cross-tree state -> a Provider (`shares: { value, receives }`, consumers use `reads` and `$.send`).
  3. Fetched/cached async data -> `Query.Service` + `queries` on Components + `AsyncResult.match`.
  4. In-flight Command status -> `h.isRunning(MyCommand)` (never add manual `isLoading` booleans).
- **Commands & concurrency**: Use `Command.make` / `Command.Service`. Pick explicit overlap modes (`concurrent`, `switch`, `queue`) when overlapping triggers matter.
- **Headless UI**: Prefer `@effect/ui-kit` (41 headless accessible components: `Button`, `Dialog`, `Select`, `Tabs`, `Popover`, `Tooltip`, `VirtualList`, etc.) and `parts` for custom headless behavior.
- **Styling**: Use Tailwind CSS v4 utility classes directly via `.class(...)` and `data-[*]:` variants backed by semantic `oklch()` tokens in `apps/web/src/app.css` and shared recipes in `apps/web/src/ui.ts`. Avoid dynamic inline `style` attributes.
- **Services & code splitting**: Provide services per Component with `Component.provide(Layer)`. Code-split heavy Components with `Component.lazy`.
- **Keys**: Omit `key` for a single child of a component; require unique `key` for list rows and conditional branches whose state must not carry over. Use `h.keepAlive` only when hidden children must retain state.

## Testing pyramid

- `*.story.test.ts`: `Story.make(Component, props)` for pure `update` transitions and expected Commands (`expectExact`, `resolve`).
- `*.scene.test.ts`: `HtmlScene.make(Component, props)` + `HtmlLocator` (`role`, `label`, `text`) for rendered markup, ARIA state, and `h.isRunning(...)` states.
- `*.play.test.ts`: `HtmlPlay.make(Component, props)` + `TestClock.adjust(...)` for full flows running real Commands, Subscriptions, Queries, and Layers without a browser.

## Live DevTools & MCP

Running `bun run dev` starts `DevToolsVite.plugin({ dispatch: true })` and exposes the Effect UI DevTools MCP server at `http://127.0.0.1:4774/mcp` (`.mcp.json` server `effect-ui`) plus in-page WebMCP (`effect_ui_*`). Use it to inspect live state, diffs, causal chains, and time-travel entries. Keep secrets out of Component Models or wrap them with `Schema.Redacted`.
