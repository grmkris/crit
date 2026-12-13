import { Command, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Effect, Schema } from 'effect'
import { loadPageState, savePageStateKey } from '../../web/src/ui/pageState.ts'
import { Badge, Button, TextArea } from '../../web/src/ui/primitives.ts'

const Model = Schema.Struct({
  notes: Schema.String,
  syncStatus: Schema.Literals(['loading', 'synced', 'saving', 'offline']),
  saveSeq: Schema.Number,
})

const Message = UiSchema.TaggedEnum({
  SetNotes: { value: Schema.String },
  PersistDebounced: { seq: Schema.Number },
  Loaded: { ok: Schema.Boolean, notes: Schema.String },
  Saved: { ok: Schema.Boolean },
})

const LoadCmd = Command.make('LoadCmd', { args: {} }, () =>
  Effect.promise(async () => {
    const res = await loadPageState()
    const notes = typeof res.entries['notes']?.value === 'string' ? res.entries['notes'].value : ''
    return Message.Loaded({ ok: res.ok, notes })
  }),
)

const ScheduleSaveCmd = Command.make('ScheduleSaveCmd', { args: { seq: Schema.Number } }, ({ seq }) =>
  Effect.sleep('600 millis').pipe(Effect.as(Message.PersistDebounced({ seq }))),
)

const SaveCmd = Command.make('SaveCmd', { args: { notes: Schema.String } }, ({ notes }) =>
  Effect.promise(async () => {
    const res = await savePageStateKey('notes', notes)
    return Message.Saved({ ok: res.ok })
  }),
)

export const App = Html.component({
  name: 'CritTemplatePage',
  model: Model,
  message: Message,
}).make({
  init: ($) => $.set({ notes: '', syncStatus: 'loading', saveSeq: 0 }).run(LoadCmd.make({})),
  update: {
    SetNotes: ($, { value }) => {
      const seq = $.model.saveSeq + 1
      return $.evolve({ notes: value, syncStatus: 'saving', saveSeq: seq }).run(ScheduleSaveCmd.make({ seq }))
    },
    PersistDebounced: ($, { seq }) =>
      seq === $.model.saveSeq ? $.run(SaveCmd.make({ notes: $.model.notes })) : $,
    Loaded: ($, { ok, notes }) => $.evolve({ notes, syncStatus: ok ? 'synced' : 'offline' }),
    Saved: ($, { ok }) => $.evolve({ syncStatus: ok ? 'synced' : 'offline' }),
  },
  view: (h, model) =>
    h.main.class('max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6').children(
      h.header.class('space-y-1.5').children(
        h.div.class('flex items-center gap-2').children(
          h.h1.class('text-2xl font-bold tracking-tight').children('Page title'),
          Badge(h, { variant: model.syncStatus === 'synced' ? 'ok' : 'secondary' }).children(
            model.syncStatus === 'synced' ? 'Synced to D1' : model.syncStatus === 'saving' ? 'Saving…' : 'Local',
          ),
        ),
        h.p.class('text-sm text-muted-foreground').children('One-line summary of this review page.'),
      ),
      h.section
        .attr('data-review-id', 'feedback-card')
        .class('rounded-xl border border-border bg-card p-5 space-y-3')
        .children(
          h.h2.class('text-sm font-semibold').children('Feedback for agents (saved to D1)'),
          TextArea(h, {
            value: model.notes,
            rows: 4,
            placeholder: 'Write notes or revisions here — agents read them with `bun run state <slug>`.',
            onInput: (value) => Message.SetNotes({ value }),
          }),
          h.div.class('flex justify-end').children(
            Button(h, {
              variant: 'outline',
              size: 'sm',
              onPress: Message.PersistDebounced({ seq: model.saveSeq }),
            }).children('Save now'),
          ),
        ),
    ),
})
