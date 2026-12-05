/** Shared `@effect/ui-kit` modal Dialog shell with native portal, focus trap, Escape, and backdrop click-to-close. */
import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import { Dialog } from '@effect/ui-kit'
import type { AppMessage } from '../AppModel.ts'
import { Button } from '../ui/primitives.ts'

export const renderModalDialog = (
  h: Html.H<AppMessage>,
  opts: {
    readonly key: string
    readonly open: boolean
    readonly onClose: AppMessage
    readonly title: string
    readonly subtitle: string
    readonly content: View.Input<AppMessage>
  },
) =>
  Dialog(h, {
    key: opts.key,
    props: { open: opts.open, modal: true },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => opts.onClose,
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.div.children(
        dialog
          .portal(h.dialog)
          ?.children(
            dialog.backdrop(h.div.class('fixed inset-0 z-40 bg-black/50 backdrop-blur-xs')),
            dialog
              .viewport(h.div.class('fixed inset-0 z-50 grid place-items-center p-3 sm:p-4'))
              .children(
                dialog
                  .popup(
                    h.div.class(
                      'w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-xl outline-none',
                    ),
                  )
                  .children(
                    h.div
                      .class(
                        'flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5 sm:py-3.5',
                      )
                      .children(
                        h.div.children(
                          h.h2.class('text-base font-semibold text-foreground').children(opts.title),
                          h.p.class('mt-0.5 text-xs text-muted-foreground').children(opts.subtitle),
                        ),
                        Button(h, { variant: 'ghost', size: 'icon-xs', onPress: opts.onClose }).children('✕'),
                      ),
                    h.div.class('p-4 sm:p-5').children(opts.content),
                  ),
              ),
          ),
      ),
  })
