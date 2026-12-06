/** Sign-in view powered by `@yielded/auth`: WebAuthn Passkeys + 6-digit Email OTP code. */
import type { Html } from '@effect/ui/html'
import { AppMessage, type AppModel } from '../AppModel.ts'
import { Button, TextInput } from '../ui/primitives.ts'

const renderEmailRequestForm = (h: Html.H<AppMessage>, model: AppModel) =>
  h.form
    .class('flex flex-col gap-3')
    .on('submit', AppMessage.SubmittedEmailRequest(), { preventDefault: true })
    .children(
      h.label.class('flex flex-col gap-1.5').children(
        h.span.class('text-xs font-medium text-muted-foreground').children('Team email'),
        TextInput(h, {
          type: 'email',
          inputMode: 'email',
          autoComplete: 'email',
          value: model.loginEmail,
          placeholder: 'you@domain.com',
          class: 'h-10 sm:h-9 text-base sm:text-sm',
          onInput: (value) => AppMessage.ChangedLoginField({ field: 'email', value }),
        }),
      ),
      h.button
        .attr('type', 'submit')
        .prop('disabled', model.busy || model.loginEmail.trim() === '')
        .class(
          'h-10 sm:h-9 w-full rounded-lg border border-border bg-secondary px-4 text-xs font-semibold text-secondary-foreground hover:bg-secondary/80 disabled:opacity-50 cursor-pointer',
        )
        .children(model.busy ? 'Sending…' : 'Send 6-digit code'),
    )

const renderEmailVerifyForm = (h: Html.H<AppMessage>, model: AppModel) =>
  h.form
    .class('flex flex-col gap-3')
    .on('submit', AppMessage.SubmittedEmailVerify(), { preventDefault: true })
    .children(
      h.p
        .class('text-xs text-muted-foreground')
        .children(`Code sent to ${model.loginEmail}. Check your inbox and enter the 6 digits below.`),
      h.label.class('flex flex-col gap-1.5').children(
        h.span.class('text-xs font-medium text-muted-foreground').children('6-digit code'),
        TextInput(h, {
          value: model.loginCode,
          inputMode: 'numeric',
          autoComplete: 'one-time-code',
          placeholder: '123456',
          class: 'h-11 sm:h-10 font-mono text-center text-base tracking-widest',
          onInput: (value) => AppMessage.ChangedLoginField({ field: 'code', value }),
        }),
      ),
      h.div.class('flex gap-2').children(
        Button(h, {
          variant: 'outline',
          size: 'sm',
          class: 'h-10 sm:h-8 px-3',
          onPress: AppMessage.ResetLoginCode(),
        }).children('Back'),
        h.button
          .attr('type', 'submit')
          .prop('disabled', model.busy || model.loginCode.trim() === '')
          .class(
            'h-10 sm:h-8 flex-1 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary/85 disabled:opacity-50 cursor-pointer',
          )
          .children(model.busy ? 'Verifying…' : 'Verify & sign in'),
      ),
    )

export const renderLoginView = (h: Html.H<AppMessage>, model: AppModel) => {
  const siteTitle = typeof document !== 'undefined' && document.title.trim() !== '' ? document.title : 'crit'
  return h.main.class('grid min-h-dvh place-items-center bg-background p-6 text-foreground').children(
    h.div.class('w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-sm flex flex-col gap-5').children(
      h.div
        .class('flex flex-col gap-1')
        .children(
          h.h1.class('text-lg font-bold tracking-tight text-foreground').children(`Sign in to ${siteTitle}`),
          h.p
            .class('text-xs text-muted-foreground')
            .children('Use a registered passkey or receive a 6-digit sign-in code at your team email.'),
        ),
      model.error !== null &&
        model.error.trim() !== '' &&
        h.div
          .class(
            'rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive',
          )
          .children(model.error),
      Button(h, {
        variant: 'default',
        class: 'h-10 w-full text-sm font-semibold',
        props: { disabled: model.busy },
        onPress: AppMessage.ClickedPasskeySignIn(),
      }).children(model.busy ? 'Working…' : 'Sign in with Passkey'),
      h.div
        .class('flex items-center gap-2 text-[11px] text-muted-foreground')
        .children(
          h.span.class('h-px flex-1 bg-border'),
          h.span.children('or email code'),
          h.span.class('h-px flex-1 bg-border'),
        ),
      !model.loginCodeSent ? renderEmailRequestForm(h, model) : renderEmailVerifyForm(h, model),
    ),
  )
}
