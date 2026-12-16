---
name: effect-ui
description: Build, style, debug, and test Effect UI (effect/ui, effect/ui/html, effect/ui/kit) components in crit. Use before creating or modifying any frontend Component, Command, Subscription, Query, Provider, or Story/Scene/Play test.
---

# Effect UI in `crit`

`effect/ui` (built directly into `effect@4.2.1`) is a Layer-composed Elm Architecture frontend library where every Component is a self-contained program with Schema-typed `props`, `model`, `message`, and optional `events`.

## Read first

1. `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/src/90_ui/` — official guidance for the exact installed `effect/ui` version.
2. Installed declarations under `node_modules/effect/dist/ui/` (`effect/ui`, `effect/ui/html`, `effect/ui/kit`, `effect/ui/testing`, `effect/ui/html/testing`) when an API detail is unclear.

## Component architecture

- **Self-contained Components**: Define with `Html.component({ name, props?, model, message, events?, shares?, reads?, queries? }).make({ init, update, subscriptions?, view | parts })` imported from `effect/ui/html`.
- **Messages**: Define with `UiSchema.TaggedEnum({ ... })` from `effect/ui`. Update handlers receive `$` and payload: use `$.evolve({ ... })`, `$.run(Cmd.make({ ... }))`, `$.emit(...)`, and `$.send(Provider, msg)`.
- **Four state homes** (keep Models minimal):
  1. Component's own mutable UI state -> its `model`.
  2. Shared cross-tree state -> a Provider (`shares: { value, receives }`, consumers use `reads` and `$.send`).
  3. Fetched/cached async data -> `Query.Service` + `queries` on Components + `AsyncResult.match`.
  4. In-flight Command status -> `h.isRunning(MyCommand)` (never add manual `isLoading` booleans).
- **Commands & concurrency**: Use `Command.make` / `Command.Service` from `effect/ui`. Pick explicit overlap modes (`concurrent`, `switch`, `queue`) when overlapping triggers matter.
- **Headless UI**: Prefer `effect/ui/kit` (headless accessible components: `Button`, `Dialog`, `Select`, `Tabs`, `Popover`, `Tooltip`, `Sortable`, `VirtualList`, etc.).
- **Styling**: Use Tailwind CSS v4 utility classes directly via `.class(...)` and `data-[*]:` variants backed by semantic `oklch()` tokens in `template/web/src/styles.css`.
- **Services & code splitting**: Provide services per Component with `Component.provide(Layer)`. Code-split heavy Components with `Component.lazy`.

## Testing pyramid

- `*.story.test.ts`: `Story.make(Component, props)` from `effect/ui/testing` for pure `update` transitions and expected Commands.
- `*.scene.test.ts`: `HtmlScene.make(Component, props)` + `HtmlLocator` from `effect/ui/html/testing` for rendered markup and ARIA state.
- `*.play.test.ts`: `HtmlPlay.make(Component, props)` + `TestClock.adjust(...)` from `effect/ui/html/testing` for full flows without a browser.
